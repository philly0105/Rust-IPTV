// The application and its object graph. Everything app-wide hangs off `App.get()`:
//
//     val app = App.get()
//     app.store      user state            app.cache     the catalog cache
//     app.catalog    the catalog worker    app.epg       the guide worker
//     app.parental   locks and the PIN     app.relay     the home relay settings, or null
//     app.http       HTTP for core code    app.okHttp    the shared OkHttpClient (Coil, ExoPlayer)
//     app.player     the one PlayerEngine  app.scope     a main-thread scope that outlives screens
//
// The graph is built off the main thread (the Store reads its files); `ready` completes when it
// is there. MainActivity waits for it, so screens never see it half built.
package com.philly.tsrustiptv.tv

import android.app.Application
import android.util.Log
import androidx.lifecycle.Lifecycle
import coil3.ImageLoader
import coil3.SingletonImageLoader
import coil3.network.okhttp.OkHttpNetworkFetcherFactory
import com.philly.tsrustiptv.core.Cache
import com.philly.tsrustiptv.core.Catalog
import com.philly.tsrustiptv.core.EpgService
import com.philly.tsrustiptv.core.Http
import com.philly.tsrustiptv.core.Import
import com.philly.tsrustiptv.core.OkHttpHttp
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.RelaySettings
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.XtreamIndexer
import com.philly.tsrustiptv.core.isStale
import com.philly.tsrustiptv.core.nowSec
import com.philly.tsrustiptv.tv.player.PlayerEngine
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.errorText
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import java.io.File
import java.io.IOException
import java.util.concurrent.TimeUnit

class App : Application() {
    companion object {
        private lateinit var instance: App

        /** The application. Its graph is ready once a screen composes. */
        fun get(): App = instance

        private const val TAG = "Tsrust"
    }

    /** Work that must outlive a screen (a sync started from Sources, say). Main thread. */
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    /** Completes when the graph below is built. */
    val ready = CompletableDeferred<Unit>()

    lateinit var okHttp: OkHttpClient
        private set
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

    /** The home relay of a private install (saved by the import), null without one. */
    val relay: RelaySettings?
        get() = Import.relay(store)

    /**
     * The activity that owns the player: set when one starts. A finishing activity whose callbacks
     * arrive after a newer one started leaves the player alone. Main thread.
     */
    var foreground: MainActivity? = null

    /** When the background index last saw the player busy or the app away (`System.currentTimeMillis`). */
    private var lastBusy = 0L

    override fun onCreate() {
        super.onCreate()
        instance = this
        okHttp = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(20, TimeUnit.SECONDS)
            .build()
        http = OkHttpHttp(okHttp)
        player = PlayerEngine(this, okHttp)
        // Images load through the same client; they don't count against the provider budget.
        SingletonImageLoader.setSafe { context ->
            ImageLoader.Builder(context).components { add(OkHttpNetworkFetcherFactory(callFactory = { okHttp })) }.build()
        }
        scope.launch {
            withContext(Dispatchers.IO) {
                store = Store(File(filesDir, "store"))
                cache = Cache(File(filesDir, "tsr"))
                parental = Parental(store)
                catalog = Catalog(store, cache, http, parental, relay = { relay })
                // Fetches only while nothing plays and the app is in front, so its requests never
                // sit beside a stream on the account; each fetch queues behind the provider mutex.
                indexer = XtreamIndexer(catalog, store, cache, idleFor = ::idleMs)
                epg = EpgService(catalog, cache, store, http)
                importSources()
            }
            ready.complete(Unit)
            try {
                indexer.run()
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                // As on Roku: a broken index stops, the app goes on.
                Log.w(TAG, "background index stopped: ${e.javaClass.simpleName}")
            }
        }
    }

    /** Milliseconds since the player last held a stream or the app was last away. Main thread. */
    private fun idleMs(): Long {
        val now = System.currentTimeMillis()
        val inFront = foreground?.lifecycle?.currentState?.isAtLeast(Lifecycle.State.STARTED) == true
        if (player.streaming || !inFront) lastBusy = now
        return now - lastBusy
    }

    /**
     * Reads the import file of a private install, which the installer pushes to
     * `<external files>/import/sources.json` (adb push to /sdcard/Android/data/<package>/files/import/):
     * adds its sources and saves its relay settings, then deletes the file. A file that does not
     * parse is left in place. Logs counts only, never a value of the file.
     */
    private fun importSources() {
        val file = File(getExternalFilesDir(null) ?: return, "import/sources.json")
        val text = try {
            file.readText(Charsets.UTF_8)
        } catch (e: IOException) {
            return
        }
        val result = Import.run(text, store)
        if (result == null) {
            Log.w(TAG, "import file not read: not a sources file")
            return
        }
        if (!file.delete()) Log.w(TAG, "import file not deleted")
        if (result.added > 0) Log.i(TAG, "imported ${result.added} source(s)")
        if (result.relay != null) Log.i(TAG, "relay on for one source")
    }

    /**
     * Syncs every source whose catalog is older than 12 hours, one after the other, and says so
     * through `toast` (one line for the lot, then one per source). The shell runs this at start
     * and every hour while the app is open.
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
            when (val out = catalog.sync(source.id)) {
                is Outcome.Ok -> toast(getString(R.string.sync_done, source.name), ToastKind.Success)
                is Outcome.Err -> toast(getString(R.string.sync_failed, source.name) + " " + errorText(this, out), ToastKind.Error)
            }
        }
    }
}
