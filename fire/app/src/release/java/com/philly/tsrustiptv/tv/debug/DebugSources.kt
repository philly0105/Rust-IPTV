// The release twin of src/debug's DebugSources: the same members, all empty. A release build has
// no demo source, no sample and no drawn art, and this file names none of them, so none of that
// code can reach the release APK.
package com.philly.tsrustiptv.tv.debug

import android.os.Bundle
import coil3.ComponentRegistry
import com.philly.tsrustiptv.core.FeaturedQueries
import com.philly.tsrustiptv.core.Provider
import com.philly.tsrustiptv.core.Store
import com.philly.tsrustiptv.core.StreamingQueries
import java.io.File

object DebugSources {
    /** No extra provider types in a release build. */
    val providers: Map<String, Provider> = emptyMap()

    /** Nothing to add or switch in a release build. */
    fun onLaunch(extras: Bundle?, filesDir: File, store: Store) = Unit

    /** No extra image components in a release build. */
    fun images(builder: ComponentRegistry.Builder) = Unit

    /** The real index, always. */
    fun queries(real: StreamingQueries): StreamingQueries = real

    /** The real featured details, always. */
    fun featured(real: FeaturedQueries): FeaturedQueries = real
}
