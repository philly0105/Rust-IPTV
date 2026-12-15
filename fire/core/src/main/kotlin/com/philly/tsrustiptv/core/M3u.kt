// M3U playlists (m3u area). Placeholder: every call answers UNSUPPORTED until the area lands.
// Keep the object's name; ProviderRegistry.default() registers it.
package com.philly.tsrustiptv.core

object M3uProvider : UnsupportedProvider() {
    override val streamUrlIsLocal: Boolean get() = true
    override val cachesSeriesInfo: Boolean get() = false
}
