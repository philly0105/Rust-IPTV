// Each service's entrance: an overlay drawn above its page for about a second the first time the
// service opens (EntranceHost decides when), with the two points of it the host times the page by. An entrance reads `progress()` (0 to 1) only inside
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
import com.philly.tsrustiptv.tv.ui.streaming.looks.AppleTvPlusBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.AppleTvPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.CrunchyrollBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.CrunchyrollEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.DiscoveryPlusBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.DiscoveryPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.DisneyPlusBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.DisneyPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.HboMaxBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.HboMaxEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.HuluBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.HuluEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.NetflixBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.NetflixEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ParamountPlusBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.ParamountPlusEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.PeacockBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.PeacockEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.PrimeVideoBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.PrimeVideoEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ShowtimeBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.ShowtimeEntrance
import com.philly.tsrustiptv.tv.ui.streaming.looks.ViaplayBeats
import com.philly.tsrustiptv.tv.ui.streaming.looks.ViaplayEntrance

/** One look's entrance overlay, drawn in a full-screen box above the page. */
typealias EntranceArt = @Composable BoxScope.(progress: () -> Float, look: ActiveLook) -> Unit

/**
 * Two points of an entrance, as shares of its length. At `rest` its picture stands still (the
 * wordmark whole, nothing half way): the host holds the clock there when the page's first screen,
 * built beneath the opening, is not whole yet. At `reveal` the entrance first lets the page show,
 * through its own reveal or the host's closing fade; `rest <= reveal`, the overlay covers the whole
 * screen until then, and nothing of the page may arrive after it.
 */
data class EntranceBeats(val rest: Float, val reveal: Float)

/**
 * The plain entrance: the page colour over everything and the wordmark in its middle, holding for
 * the first half, then both fading as the page comes through. A look without its own choreography
 * uses it.
 */
val FadeEntrance: EntranceArt = { progress, look ->
    val bg = Color(look.spec.palette.bg)
    androidx.compose.foundation.layout.Box(
        Modifier
            .fillMaxSize()
            // Whole until the middle: the page beneath is being built and must not show before.
            .drawBehind { drawRect(bg, alpha = (2f - 2f * progress()).coerceIn(0f, 1f)) },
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

/** The plain fade's points: it stands still until the middle and shows the page from there. */
val FadeBeats = EntranceBeats(rest = 0.5f, reveal = 0.5f)

/** Each service's entrance by look id. */
object Entrances {
    private val byId: Map<String, Pair<EntranceArt, EntranceBeats>> = mapOf(
        "netflix" to (NetflixEntrance to NetflixBeats),
        "disney-plus" to (DisneyPlusEntrance to DisneyPlusBeats),
        "apple-tv-plus" to (AppleTvPlusEntrance to AppleTvPlusBeats),
        "prime-video" to (PrimeVideoEntrance to PrimeVideoBeats),
        "hbo-max" to (HboMaxEntrance to HboMaxBeats),
        "hulu" to (HuluEntrance to HuluBeats),
        "paramount-plus" to (ParamountPlusEntrance to ParamountPlusBeats),
        "peacock" to (PeacockEntrance to PeacockBeats),
        "showtime" to (ShowtimeEntrance to ShowtimeBeats),
        "discovery-plus" to (DiscoveryPlusEntrance to DiscoveryPlusBeats),
        "crunchyroll" to (CrunchyrollEntrance to CrunchyrollBeats),
        "viaplay" to (ViaplayEntrance to ViaplayBeats),
    )

    /** The entrance of look `id`; the plain fade for an id without one. */
    fun of(id: String): EntranceArt = byId[id]?.first ?: FadeEntrance

    /** Where the entrance of look `id` rests and where it shows the page. */
    fun beats(id: String): EntranceBeats = byId[id]?.second ?: FadeBeats
}
