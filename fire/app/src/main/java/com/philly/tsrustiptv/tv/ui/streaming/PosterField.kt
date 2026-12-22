package com.philly.tsrustiptv.tv.ui.streaming

import android.graphics.Bitmap
import android.util.Log
import android.util.LruCache
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import coil3.compose.AsyncImagePainter
import coil3.request.ImageRequest
import coil3.request.allowHardware
import coil3.toBitmap
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The field's size in pixels: a 2:3 poster boiled down to its six by nine main colours. */
private const val FIELD_W = 6
private const val FIELD_H = 9

/** Fields kept while the app runs: 54 pixels each, so all of them together stay well under 1 MB. */
private const val FIELDS_MAX = 300

/**
 * The fields made so far, by poster address, so a card that scrolls back into its rail or a page
 * opened again draws its field in its first frame instead of making it again.
 */
private val fields = LruCache<String, ImageBitmap>(FIELDS_MAX)

/**
 * A poster and the colour field behind it, from one request. A wide card and the featured art
 * show both, and asking for each on its own downloaded and decoded every poster twice on a first
 * view (the image loader does not join two requests for one address); the two answers, a small
 * software bitmap and a card-sized hardware one, also took each other's place in the loader's
 * memory cache, so each missed it the next time. Here the poster is asked for once, as a software
 * bitmap, and the field is made from it:
 *
 *     val art = rememberPosterArt(title.poster)
 *     PosterField(art.field, colors.surface3, Modifier.fillMaxSize())
 *     AsyncImage(model = art.request, contentDescription = null, onSuccess = art.onPoster)
 */
@Stable
class PosterArt internal constructor(private val url: String, val request: ImageRequest, private val scope: CoroutineScope) {
    /** The poster's field; null until the poster has loaded, and when there is none or it fails. */
    var field by mutableStateOf(fields.get(url))
        private set

    /** AsyncImage's `onSuccess`: makes the field from the poster that just loaded. */
    val onPoster: (AsyncImagePainter.State.Success) -> Unit = { loaded ->
        if (field == null) {
            scope.launch {
                try {
                    val poster = loaded.result.image.toBitmap()
                    // Kept inside the block, so a card that leaves while it runs still leaves its field behind.
                    field = withContext(Dispatchers.Default) { shrink(poster).also { fields.put(url, it) } }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    Log.w("PosterField", "field failed: ${e.javaClass.simpleName}")
                }
            }
        }
    }
}

/** The request for the poster at `url` and its field, kept while the address stays the same. */
@Composable
fun rememberPosterArt(url: String): PosterArt {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    return remember(url) {
        // No hardware bitmap: the field is made by reading the poster's pixels.
        PosterArt(url, ImageRequest.Builder(context).data(CellPicture(url)).allowHardware(false).build(), scope)
    }
}

/**
 * The poster shrunk to 6x9 px. It is halved until one last step of less than two to one is left,
 * so every pixel counts toward the field: a single bilinear step from a card-sized poster reads
 * four pixels a cell and skips the rest. The shrinking is done here, not left to the image loader,
 * because a fetcher that hands over a ready bitmap (the debug sample's drawn posters) is never
 * resampled by it.
 */
private fun shrink(poster: Bitmap): ImageBitmap {
    var small = poster
    while (small.width >= FIELD_W * 2 && small.height >= FIELD_H * 2) {
        small = Bitmap.createScaledBitmap(small, small.width / 2, small.height / 2, true)
    }
    return Bitmap.createScaledBitmap(small, FIELD_W, FIELD_H, true).asImageBitmap()
}

/**
 * A poster's 6x9 px field drawn scaled up with bilinear filtering: a soft colour field without
 * blur (Fire TV draws no blur before Android 12). `fallback` fills the area while `field` is null:
 * until the poster has loaded, and for good when there is none or it fails.
 */
@Composable
fun PosterField(field: ImageBitmap?, fallback: Color, modifier: Modifier = Modifier) {
    Box(modifier.background(fallback)) {
        if (field != null) {
            Canvas(Modifier.fillMaxSize()) {
                drawImage(
                    field,
                    srcOffset = IntOffset.Zero,
                    srcSize = IntSize(field.width, field.height),
                    dstSize = IntSize(size.width.toInt(), size.height.toInt()),
                    filterQuality = FilterQuality.Low,
                )
            }
        }
    }
}
