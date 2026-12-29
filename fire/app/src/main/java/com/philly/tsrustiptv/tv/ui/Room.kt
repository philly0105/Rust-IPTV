// The room follows the picture (docs/design.md, Look). A screen says which artwork it is about,
// through HeroArt or RoomFrom; its colour is read once it has loaded, and TsrTheme turns it into
// the app's surfaces, lines and quiet text (core/Room.kt).
//
// - A screen that shows no artwork of its own (Settings, Library) says nothing and keeps the
//   colour the app had, so the room changes with what is on screen, never with a click on a tab.
// - Only the "Picture" accent follows pictures. Every other accent is a room of one hue.
// - A picture is read from what the image loader already decoded for the screen: a reading asks
//   nobody for anything.
// - The last room is kept for the next start (SharedPreferences "room"), so a launch does not
//   start in one colour and turn to another.
package com.philly.tsrustiptv.tv.ui

import android.content.Context
import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.State
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.draw.drawWithCache
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.graphics.lerp
import coil3.Image
import coil3.toBitmap
import com.philly.tsrustiptv.core.ArtReading
import com.philly.tsrustiptv.core.Room
import com.philly.tsrustiptv.core.RoomSeed
import com.philly.tsrustiptv.tv.App
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The colour the page on top lends the room. Main thread. */
object RoomLight {
    private const val PREFS = "room"

    var seed by mutableStateOf(Room.DEFAULT)
        private set

    /** The room the last run ended in. Called before the first screen composes, off the main thread. */
    fun restore(context: Context) {
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val c = prefs.getFloat("c", -1f)
        val h = prefs.getFloat("h", -1f)
        if (c in 0f..1f && h in 0f..360f) seed = RoomSeed(c.toDouble(), h.toDouble())
    }

    fun show(context: Context, next: RoomSeed) {
        if (next == seed) return
        seed = next
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putFloat("c", next.c.toFloat()).putFloat("h", next.h.toFloat()).apply()
    }
}

/** What was read from pictures so far (core ArtReading), by the picture's address. Main thread. */
object ArtReadings {
    /** The side of the square a picture is read at. Its colour needs no more. */
    private const val SIDE = 24
    private const val KEEP = 600

    private val readings = object : LinkedHashMap<String, ArtReading>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, ArtReading>): Boolean = size > KEEP
    }

    /** What is known of a picture now, null while it has not been read. */
    fun known(url: String): ArtReading? = readings[url]

    /** Reads a picture that has loaded, once per picture. One that cannot be read lends no colour. */
    suspend fun read(url: String, image: Image): ArtReading {
        readings[url]?.let { return it }
        val reading = withContext(Dispatchers.Default) {
            try {
                Room.read(pixels(image))
            } catch (e: RuntimeException) {
                // Not a bitmap, or one recycled meanwhile: the name's colour stands in.
                ArtReading(null, solid = false, darkInk = false)
            }
        }
        readings[url] = reading
        return reading
    }

    private fun pixels(image: Image): IntArray {
        val shown = image.toBitmap()
        // A hardware bitmap cannot be read or scaled in software: a copy can.
        val plain = if (shown.config == Bitmap.Config.ARGB_8888 || shown.config == Bitmap.Config.RGB_565) shown else shown.copy(Bitmap.Config.ARGB_8888, false)
        val small = Bitmap.createScaledBitmap(plain, SIDE, SIDE, true)
        return IntArray(SIDE * SIDE).also { small.getPixels(it, 0, SIDE, 0, 0, SIDE, SIDE) }
    }
}

/** Gives the room `seed` while the screen is on top with nothing over it. Null leaves it as it is. */
@Composable
fun RoomFrom(seed: RoomSeed?) {
    val active = LocalScreenActive.current
    LaunchedEffect(active, seed) {
        if (active && seed != null) RoomLight.show(App.get(), seed)
    }
}

/** Fills with the page's colour, on its way to another room included. */
fun Modifier.roomFill(wash: State<Color>): Modifier = drawBehind { drawRect(wash.value) }

/** What is left of a picture on its way down into the page, by how far down (0..1) it is. */
private val MELT = listOf(0f to 1f, 0.38f to 1f, 0.52f to 0.8f, 0.66f to 0.4f, 0.8f to 0.12f, 0.94f to 0f, 1f to 0f)

/**
 * Drawn over a picture at the top of a page: the page's colour, rising from the foot, so the
 * picture melts into the room instead of ending at an edge. `from` and `to` say where along the
 * height (0..1) it starts and is complete.
 */
fun Modifier.meltDown(wash: State<Color>, from: Float = 0f, to: Float = 1f): Modifier = drawWithCache {
    val color = wash.value
    val stops = MELT.map { (at, left) -> (from + (to - from) * at) to color.copy(alpha = 1f - left) }.toTypedArray()
    val brush = Brush.verticalGradient(*stops)
    onDrawBehind { drawRect(brush) }
}

/**
 * The page's colour rising from nothing at the top: rows running on under it fade out. In a layer of
 * its own, so a frame of a change of room draws it and not the page around it.
 */
fun Modifier.fadeInto(wash: State<Color>): Modifier = graphicsLayer().drawWithCache {
    val brush = Brush.verticalGradient(listOf(wash.value.copy(alpha = 0f), wash.value))
    onDrawBehind { drawRect(brush) }
}

/**
 * The shade under a hero's words: the page's colour with the lights out, near solid at the start
 * of the line and gone past their end, at `reach` of the width.
 */
fun Modifier.shadeAcross(wash: State<Color>, reach: Float = 0.72f): Modifier = drawWithCache {
    val color = lerp(wash.value, Color.Black, 0.5f)
    val brush = Brush.horizontalGradient(
        0f to color.copy(alpha = 0.88f),
        reach * 0.42f to color.copy(alpha = 0.76f),
        reach * 0.7f to color.copy(alpha = 0.46f),
        reach * 0.86f to color.copy(alpha = 0.2f),
        reach to color.copy(alpha = 0f),
    )
    onDrawBehind { drawRect(brush) }
}
