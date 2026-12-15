// Xtream Codes accounts (providers area). Placeholder: every call answers UNSUPPORTED until the
// area lands. Keep the object's name; ProviderRegistry.default() registers it.
package com.philly.tsrustiptv.core

object XtreamProvider : UnsupportedProvider() {
    override val streamUrlIsLocal: Boolean get() = true
}
