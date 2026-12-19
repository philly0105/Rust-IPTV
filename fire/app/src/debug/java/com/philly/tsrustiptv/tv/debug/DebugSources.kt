// What a debug build adds to the app: the Streaming sample (B 9.1) answering the Streaming screens
// while it is on, the tsrdemo:// art, and the debug demo source. The release twin in src/release
// has the same members, all empty, and names none of these classes.
package com.philly.tsrustiptv.tv.debug

import android.os.Bundle
import coil3.ComponentRegistry
import coil3.Uri
import com.philly.tsrustiptv.core.CatalogItem
import com.philly.tsrustiptv.core.FeaturedInfo
import com.philly.tsrustiptv.core.FeaturedQueries
import com.philly.tsrustiptv.core.IndexStatus
import com.philly.tsrustiptv.core.Provider
import com.philly.tsrustiptv.core.SavedTitle
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.core.ServiceRails
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingQueries
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.core.TitleCopy
import com.philly.tsrustiptv.core.TitlePage
import com.philly.tsrustiptv.core.Wall
import com.philly.tsrustiptv.tv.App
import kotlinx.coroutines.flow.StateFlow
import java.io.File

object DebugSources {
    /** Extra provider types: debug {"streaming-demo" to StreamingDemoProvider}; release emptyMap(). */
    val providers: Map<String, Provider> = mapOf(StreamingDemoProvider.TYPE to StreamingDemoProvider)

    /** Whether the screens read the sample; set from the launch extra "streamingSample". */
    @Volatile private var sampleOn = SAMPLE_DEFAULT

    // Built on first use: App's store and parental exist by the time anything asks.
    private val sample: StreamingSample by lazy { StreamingSample(App.get().store, App.get().parental) }

    /**
     * Adds the demo source (once; an existing "sdemo" is left alone) when the launch extras carry the
     * boolean "streamingDemo" = true or the file `File(filesDir, "streaming-demo")` exists. Also
     * reads the sample's extras: "streamingSample" (boolean; absent keeps the current choice) and
     * "streamingSampleState" (string; see StreamingSample.state).
     */
    fun onLaunch(extras: Bundle?, filesDir: File, store: Store) {
        addDemo(extras, filesDir, store)
        if (extras == null) return
        if (extras.containsKey(EXTRA_SAMPLE)) sampleOn = extras.getBoolean(EXTRA_SAMPLE, SAMPLE_DEFAULT)
        extras.getString(EXTRA_SAMPLE_STATE)?.let { sample.state = it }
    }

    /**
     * The demo half of [onLaunch]. Saved with lastSync 0, so the Shell's start-up refresh syncs it.
     * The marker file is a one-time request: it goes once the source exists, so a demo source the
     * user deleted in Sources stays deleted on the next launch.
     */
    private fun addDemo(extras: Bundle?, filesDir: File, store: Store) {
        val marker = File(filesDir, DEMO_MARKER)
        val asked = extras?.getBoolean(EXTRA_DEMO, false) == true || marker.exists()
        if (!asked) return
        val have = store.source(StreamingDemoProvider.SOURCE_ID) != null
        // saveSource refuses past the source limit; the marker then stays for a later try.
        if (have || store.saveSource(StreamingDemoProvider.source)) marker.delete()
    }

    /** Coil components: the tsrdemo:// fetcher. */
    fun images(builder: ComponentRegistry.Builder) {
        builder.add(DemoPosterFetcher.Factory(), Uri::class)
    }

    /** A StreamingQueries that answers from the sample while it is on, else from [real]. */
    fun queries(real: StreamingQueries): StreamingQueries = SampleQueries(real)

    /** The sample's featured details while the sample is on, else [real]. */
    fun featured(real: FeaturedQueries): FeaturedQueries = SampleFeatured(real)

    private const val EXTRA_DEMO = "streamingDemo"
    private const val DEMO_MARKER = "streaming-demo"
    private const val EXTRA_SAMPLE = "streamingSample"
    private const val EXTRA_SAMPLE_STATE = "streamingSampleState"

    // The switch is read on every call, so the value onLaunch sets before the Shell first composes
    // decides every screen.
    private fun q(real: StreamingQueries): StreamingQueries = if (sampleOn) sample else real
    private fun f(real: FeaturedQueries): FeaturedQueries = if (sampleOn) sample else real

    private class SampleQueries(private val real: StreamingQueries) : StreamingQueries {
        override val status: StateFlow<IndexStatus> get() = q(real).status
        override suspend fun wall(): Wall = q(real).wall()
        override suspend fun rails(service: ServiceId): ServiceRails = q(real).rails(service)
        override suspend fun page(service: ServiceId, rail: String, from: Int, limit: Int): TitlePage = q(real).page(service, rail, from, limit)
        override suspend fun continueWatching(service: ServiceId, limit: Int): List<SavedTitle> = q(real).continueWatching(service, limit)
        override suspend fun myList(service: ServiceId, limit: Int): List<SavedTitle> = q(real).myList(service, limit)
        override suspend fun featured(service: ServiceId): List<StreamingTitle> = q(real).featured(service)
        override suspend fun servicesOf(ref: String): List<ServiceId> = q(real).servicesOf(ref)
        override suspend fun resolve(copy: TitleCopy): CatalogItem? = q(real).resolve(copy)
    }

    private class SampleFeatured(private val real: FeaturedQueries) : FeaturedQueries {
        override suspend fun cached(title: StreamingTitle): FeaturedInfo? = f(real).cached(title)
        override suspend fun afterRest(title: StreamingTitle): FeaturedInfo? = f(real).afterRest(title)
    }
}
