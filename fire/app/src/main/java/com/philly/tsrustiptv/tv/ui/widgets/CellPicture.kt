// What the poster cells hand the image loader instead of an address: a cell is small, and a poster
// on TMDB's image server is asked for in the size that covers it (core PosterSize). Backdrops and
// the posters of title pages hand over the address itself and get the picture it names.
package com.philly.tsrustiptv.tv.ui.widgets

import coil3.intercept.Interceptor
import coil3.request.ErrorResult
import coil3.request.ImageResult
import coil3.size.pxOrElse
import com.philly.tsrustiptv.core.PosterSize

/** The poster at `url`, for a cell: `AsyncImage(model = CellPicture(url), ...)`. */
data class CellPicture(val url: String) {
    companion object {
        /** The image memory's key of the smaller version of the poster at `url`, for a page that shows it while the large one loads. */
        fun memoryKey(url: String): String = "cell:$url"
    }
}

/**
 * Turns a [CellPicture] into the address to load, once the cell's size is known. When the smaller
 * version fails, or turns out not to cover the cell (a wide picture given as a poster), the
 * address the panel gave is loaded instead, once.
 */
class CellPictures : Interceptor {
    override suspend fun intercept(chain: Interceptor.Chain): ImageResult {
        val url = (chain.request.data as? CellPicture)?.url ?: return chain.proceed()
        val width = chain.size.width.pxOrElse { 0 }
        val height = chain.size.height.pxOrElse { 0 }
        val smaller = PosterSize.smaller(url, width, height)
        if (smaller != null) {
            val request = chain.request.newBuilder().data(smaller).memoryCacheKey(CellPicture.memoryKey(url)).build()
            val result = chain.withRequest(request).proceed()
            // The loader decodes to the cell's size, give or take a pixel, and never scales up.
            val image = result.image
            if (result !is ErrorResult && image != null && image.width >= width - 1 && image.height >= height - 1) return result
        }
        return chain.withRequest(chain.request.newBuilder().data(url).build()).proceed()
    }
}
