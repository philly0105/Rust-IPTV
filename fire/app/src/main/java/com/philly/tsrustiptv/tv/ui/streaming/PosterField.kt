package com.philly.tsrustiptv.tv.ui.streaming

import android.graphics.Bitmap
import android.util.Log
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import coil3.SingletonImageLoader
import coil3.request.ImageRequest
import coil3.request.SuccessResult
import coil3.request.allowHardware
import coil3.toBitmap
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The field's size in pixels: a 2:3 poster boiled down to its six by nine main colours. */
private const val FIELD_W = 6
private const val FIELD_H = 9

/**
 * The poster decoded at 6x9 px and drawn scaled up with bilinear filtering: a soft colour field
 * without blur (Fire TV draws no blur before Android 12). `fallback` fills the area until the
 * poster has loaded, and stays when there is none or it fails. The shrinking is done here, not
 * left to the image loader, because a fetcher that hands over a ready bitmap (the debug sample's
 * drawn posters) is never resampled by it.
 */
@Composable
fun PosterField(url: String, fallback: Color, modifier: Modifier = Modifier) {
    val context = LocalContext.current
    var field by remember(url) { mutableStateOf<ImageBitmap?>(null) }
    LaunchedEffect(url) {
        if (url.isEmpty()) return@LaunchedEffect
        field = try {
            val request = ImageRequest.Builder(context)
                .data(url)
                // Small is plenty: the result is shrunk to 6x9 anyway.
                .size(60, 90)
                .allowHardware(false)
                .build()
            val result = SingletonImageLoader.get(context).execute(request)
            if (result is SuccessResult) {
                withContext(Dispatchers.Default) {
                    Bitmap.createScaledBitmap(result.image.toBitmap(), FIELD_W, FIELD_H, true).asImageBitmap()
                }
            } else {
                null
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            Log.w("PosterField", "field failed: ${e.javaClass.simpleName}")
            null
        }
    }
    Box(modifier.background(fallback)) {
        val image = field
        if (image != null) {
            Canvas(Modifier.fillMaxSize()) {
                drawImage(
                    image,
                    srcOffset = IntOffset.Zero,
                    srcSize = IntSize(image.width, image.height),
                    dstSize = IntSize(size.width.toInt(), size.height.toInt()),
                    filterQuality = FilterQuality.Low,
                )
            }
        }
    }
}
