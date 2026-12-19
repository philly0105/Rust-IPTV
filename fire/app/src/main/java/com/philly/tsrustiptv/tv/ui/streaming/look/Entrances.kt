// Each service's entrance: an overlay drawn above its page for about a second the first time the
// service opens (EntranceHost decides when). An entrance reads `progress()` (0 to 1) only inside
// draw or layer lambdas, so it animates without recomposing, and draws only the look's wordmark,
// colours and shapes: no images, no blur, no text.
package com.philly.tsrustiptv.tv.ui.streaming.look

import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.unit.dp
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.looks.AppleTvPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.CrunchyrollEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.DiscoveryPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.DisneyPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.HboMaxEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.HuluEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.NetflixEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ParamountPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.PeacockEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.PrimeVideoEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ShowtimeEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ViaplayEntrance

/** One look's entrance overlay, drawn in a full-screen box above the page. */
typealias EntranceArt = @Composable BoxScope.(progress: () -> Float, look: ActiveLook) -> Unit

/**
 * The plain entrance: the page colour over everything, the wordmark in its middle, both fading as
 * the page comes through. A look without its own choreography uses it.
 */
val FadeEntrance: EntranceArt = { progress, look ->
    val bg = Color(look.spec.palette.bg)
    androidx.compose.foundation.layout.Box(
        Modifier
            .fillMaxSize()
            .drawBehind { drawRect(bg, alpha = (1f - progress()).coerceIn(0f, 1f)) },
    )
    Wordmark(
        spec = look.spec.wordmark,
        height = 56.dp,
        ink = look.wordmarkInk,
        mark = look.wordmarkMark,
        gradient = look.gradient,
        modifier = Modifier
            .align(Alignment.Center)
            .graphicsLayer {
                // Holds for the first half, then fades and grows slightly as the page arrives.
                val p = progress()
                val out = ((p - 0.5f) / 0.5f).coerceIn(0f, 1f)
                alpha = 1f - out
                val s = 1f + 0.06f * out
                scaleX = s
                scaleY = s
            },
    )
}

/** Each service's entrance by look id. */
object Entrances {
    private val byId: Map<String, EntranceArt> = mapOf(
        "netflix" to NetflixEntrance,
        "disney-plus" to DisneyPlusEntrance,
        "apple-tv-plus" to AppleTvPlusEntrance,
        "prime-video" to PrimeVideoEntrance,
        "hbo-max" to HboMaxEntrance,
        "hulu" to HuluEntrance,
        "paramount-plus" to ParamountPlusEntrance,
        "peacock" to PeacockEntrance,
        "showtime" to ShowtimeEntrance,
        "discovery-plus" to DiscoveryPlusEntrance,
        "crunchyroll" to CrunchyrollEntrance,
        "viaplay" to ViaplayEntrance,
    )

    /** The entrance of look `id`; the plain fade for an id without one. */
    fun of(id: String): EntranceArt = byId[id] ?: FadeEntrance
}
