// What the top of a page is made of (docs/design.md, Look): HeroArt, the picture that runs up
// behind the tab bar and melts into the page, whose colour the room takes; ChannelIdent, a
// channel's own card where there is no picture; Still, a 16:9 picture of either; and the lines
// over a picture: LiveLine and FactsLine.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateListOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.CompositingStrategy
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import com.philly.tsrustiptv.core.ArtReading
import com.philly.tsrustiptv.core.Room
import com.philly.tsrustiptv.core.RoomSeed
import com.philly.tsrustiptv.core.initials
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.ArtReadings
import com.philly.tsrustiptv.tv.ui.RoomFrom
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.meltDown
import com.philly.tsrustiptv.tv.ui.shadeAcross
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** What a picture shows: a wide one, a poster (its upper part, over the right of the page), or a channel's logo. */
enum class ArtKind { WIDE, POSTER, CHANNEL }

/**
 * A page's picture. `url` may be empty: then the colour of `name` stands in. The same art drawn
 * again changes nothing, so a page may pass a new one on every composition.
 */
data class Art(val url: String, val name: String, val kind: ArtKind = ArtKind.WIDE)

/** How long a hero that follows focus waits for it to rest before it changes its picture. */
const val HERO_REST_MS = 260L

/** And how long before the room follows it. */
const val ROOM_REST_MS = 900L

/**
 * The picture at the top of a page, `height` tall from the screen's top edge: it runs behind the
 * tab bar, lies in the shade where the page's words are, and melts into the page. A new `art`
 * dissolves in over the last one once it has loaded; `restMs` waits first, for art that follows
 * focus. The room takes its colour (RoomFrom) while the screen is on top; `roomRestMs` later for art
 * that follows focus, because a new room composes the whole page again and a walk along a wall
 * must not.
 */
@Composable
fun HeroArt(art: Art?, height: Dp, modifier: Modifier = Modifier, restMs: Long = 0, roomRestMs: Long = 0, reach: Float = 0.72f) {
    val wash = Tsr.wash
    // The picture on screen and, while it dissolves in, the one after it.
    val layers = remember { mutableStateListOf<Art>().also { list -> art?.let(list::add) } }
    var seed by remember { mutableStateOf<RoomSeed?>(null) }
    LaunchedEffect(art) {
        if (art == null || layers.lastOrNull() == art) return@LaunchedEffect
        if (layers.isNotEmpty()) delay(restMs)
        // Two at most: one still on its way gives its place to the newer one.
        while (layers.size > 1) layers.removeAt(layers.size - 1)
        layers.remove(art)
        layers.add(art)
    }
    var lent by remember { mutableStateOf<RoomSeed?>(null) }
    LaunchedEffect(seed) {
        if (lent != null) delay(roomRestMs)
        lent = seed
    }
    RoomFrom(lent)
    Box(modifier.fillMaxWidth().height(height).clipToBounds()) {
        for (layer in layers) {
            key(layer) {
                HeroLayer(
                    layer, height,
                    onSeed = { if (layers.lastOrNull() == layer) seed = it },
                    onShown = { if (layers.lastOrNull() == layer) while (layers.size > 1) layers.removeAt(0) },
                )
            }
        }
        // One shade and one melt over whatever is under them, in a layer of their own: a frame of a change
        // of room draws these two and not the page around them.
        Box(Modifier.fillMaxSize().graphicsLayer().shadeAcross(wash, reach).meltDown(wash))
    }
}

@Composable
private fun BoxScope.HeroLayer(art: Art, height: Dp, onSeed: (RoomSeed) -> Unit, onShown: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val reading = remember { mutableStateOf(if (art.url.isEmpty()) null else ArtReadings.known(art.url)) }
    var ready by remember { mutableStateOf(art.url.isEmpty()) }
    val alpha = animateFloatAsState(if (ready) 1f else 0f, tween(Tsr.layout.washMs), label = "hero") { if (it == 1f) onShown() }
    LaunchedEffect(ready) {
        if (!ready) return@LaunchedEffect
        // A picture with no colour of its own, or none to read, lends its name's.
        onSeed(reading.value?.seed?.let(Room::flatterSeed) ?: Room.nameSeed(art.name))
        if (alpha.value == 1f) onShown()
    }
    val loaded: (coil3.Image) -> Unit = { image ->
        scope.launch {
            reading.value = ArtReadings.read(art.url, image)
            ready = true
        }
    }
    // Modulated: each part is drawn at the layer's alpha. The default draws them into a picture the
    // size of the page first, every frame of the dissolve.
    Box(Modifier.matchParentSize().graphicsLayer { this.alpha = alpha.value; compositingStrategy = CompositingStrategy.ModulateAlpha }) {
        when (art.kind) {
            ArtKind.WIDE -> if (art.url.isNotEmpty()) {
                // Decoded at 720p: it lies in the shade.
                val request = remember { ImageRequest.Builder(context).data(art.url).size(1280, 720).build() }
                AsyncImage(
                    model = request, contentDescription = null, contentScale = ContentScale.Crop, alignment = Alignment.TopCenter,
                    modifier = Modifier.fillMaxSize(), onSuccess = { loaded(it.result.image) }, onError = { ready = true },
                )
            } else {
                Tones(Room.identTones(Room.nameSeed(art.name)))
            }
            ArtKind.POSTER -> {
                // The upper part of the poster over the right of the page, fading into its colour.
                val ground = Color(Room.identTones(reading.value?.seed ?: Room.nameSeed(art.name)).second)
                Box(Modifier.fillMaxSize().background(ground))
                if (art.url.isNotEmpty()) {
                    Box(Modifier.align(Alignment.TopEnd).fillMaxWidth(0.54f).fillMaxHeight()) {
                        AsyncImage(
                            model = CellPicture(art.url), contentDescription = null, contentScale = ContentScale.Crop, alignment = FACES,
                            modifier = Modifier.fillMaxSize(), onSuccess = { loaded(it.result.image) }, onError = { ready = true },
                        )
                        Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(0f to ground, 0.45f to ground.copy(alpha = 0.25f), 0.8f to Color.Transparent)))
                    }
                }
            }
            ArtKind.CHANNEL -> {
                Tones(Room.identTones(reading.value?.seed ?: Room.nameSeed(art.name)))
                if (art.url.isNotEmpty()) {
                    IdentLogo(
                        art.url, reading.value, Modifier.align(Alignment.TopEnd).padding(end = 96.dp, top = height / 4).size(210.dp, height * 2 / 7),
                        onLoaded = loaded, onFailed = { ready = true },
                    )
                }
            }
        }
    }
}

/** Two tones of one colour across the top of a page, lit from the upper right. */
@Composable
private fun Tones(tones: Pair<Int, Int>) {
    val (lit, far) = tones
    Box(
        Modifier.fillMaxSize().drawWithCache {
            val brush = Brush.radialGradient(0f to Color(lit), 0.72f to Color(far), center = Offset(size.width * 0.74f, size.height * 0.2f), radius = size.width * 0.8f)
            onDrawBehind { drawRect(brush) }
        },
    )
}

/** A logo as large as its place, on a light plate when it is drawn in dark ink. */
@Composable
private fun IdentLogo(url: String, reading: ArtReading?, modifier: Modifier, onLoaded: (coil3.Image) -> Unit, onFailed: () -> Unit = {}) {
    val plate = reading?.darkInk == true
    Box(modifier, contentAlignment = Alignment.Center) {
        AsyncImage(
            model = url, contentDescription = null, contentScale = ContentScale.Fit,
            modifier = Modifier
                .fillMaxSize()
                .then(if (plate) Modifier.clip(RoundedCornerShape(Tsr.layout.radiusSmall)).background(Color.White.copy(alpha = 0.92f)).padding(6.dp) else Modifier)
                .alpha(if (reading == null) 0f else 1f),
            onSuccess = { onLoaded(it.result.image) }, onError = { onFailed() },
        )
    }
}

/**
 * A channel's own card, for what has no picture of its own: its logo on the logo's colour, lit from
 * one corner as a station ident is; without a logo, its initials on its name's colour. Until the
 * logo has been read the card is plain: a tint that turned into another looks like a fault.
 */
@Composable
fun ChannelIdent(logo: String, name: String, modifier: Modifier = Modifier, bare: Boolean = false) {
    val colors = Tsr.colors
    val scope = rememberCoroutineScope()
    var reading by remember(logo) { mutableStateOf(if (logo.isEmpty()) null else ArtReadings.known(logo)) }
    var failed by remember(logo) { mutableStateOf(false) }
    val words = logo.isEmpty() || failed
    val read = reading
    val tones = remember(read, words, name) { if (words || read != null) Room.identTones(read?.seed ?: Room.nameSeed(name)) else null }
    Box(
        modifier.drawWithCache {
            val brush = tones?.let { (lit, far) ->
                Brush.radialGradient(0f to Color(lit), 0.78f to Color(far), center = Offset(size.width * 0.25f, 0f), radius = size.width * 1.1f)
            }
            onDrawBehind { if (brush == null) drawRect(colors.surface2) else drawRect(brush) }
        },
        contentAlignment = Alignment.Center,
    ) {
        if (bare) return@Box
        if (words) {
            Text(initials(name), style = Tsr.type.headline.copy(letterSpacing = 0.sp), color = Color.White.copy(alpha = 0.5f), maxLines = 1)
        } else {
            IdentLogo(
                logo, read, Modifier.fillMaxWidth(0.5f).fillMaxHeight(0.5f),
                onLoaded = { image -> if (reading == null) scope.launch { reading = ArtReadings.read(logo, image) } },
                onFailed = { failed = true },
            )
        }
    }
}

/**
 * A 16:9 still: the picture cropped to it, over the title until it has loaded. `poster` shows the
 * upper part of a 2:3 picture, where the faces are.
 */
@Composable
fun Still(url: String, name: String, modifier: Modifier = Modifier, poster: Boolean = false) {
    val colors = Tsr.colors
    Box(modifier.background(colors.surface2), contentAlignment = Alignment.Center) {
        Text(
            name, Modifier.padding(8.dp), style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = colors.fgSubtle,
            maxLines = 2, overflow = TextOverflow.Ellipsis,
        )
        if (url.isNotEmpty()) {
            AsyncImage(
                model = CellPicture(url), contentDescription = null, contentScale = ContentScale.Crop, modifier = Modifier.fillMaxSize(),
                alignment = if (poster) FACES else Alignment.Center,
            )
        }
    }
}

/** Where a poster is cropped to a wide picture: a little above its middle. */
private val FACES = BiasAlignment(0f, -0.55f)

/** The red dot and "Live", with the rest of the line after it: "● Live · CNN · 12m left". */
@Composable
fun LiveLine(rest: String, modifier: Modifier = Modifier, color: Color = Tsr.colors.fgMuted) {
    val colors = Tsr.colors
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(7.dp).background(colors.liveDot, CircleShape))
        Spacer(Modifier.width(7.dp))
        Text(stringResource(R.string.common_live), style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, softWrap = false)
        if (rest.isNotEmpty()) Text(" · $rest", style = Tsr.type.body, color = color, maxLines = 1, overflow = TextOverflow.Ellipsis)
    }
}
