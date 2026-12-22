package com.philly.tsrustiptv.tv.ui.widgets

import android.content.ContextWrapper
import coil3.Canvas
import coil3.Image
import coil3.decode.DataSource
import coil3.intercept.Interceptor
import coil3.request.ErrorResult
import coil3.request.ImageRequest
import coil3.request.ImageResult
import coil3.request.SuccessResult
import coil3.size.Size
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Which addresses a poster cell loads, in order. */
class CellPicturesTest {
    private val large = "https://image.tmdb.org/t/p/w500/a.jpg"
    private val small = "https://image.tmdb.org/t/p/w342/a.jpg"

    private class Picture(override val width: Int, override val height: Int) : Image {
        override val size = 0L
        override val shareable = true
        override fun draw(canvas: Canvas) = Unit
    }

    /** The loader behind the interceptor: `answer` gives the picture at an address, null for a failure. */
    private class Loader(
        override val request: ImageRequest,
        override val size: Size,
        val asked: MutableList<Any>,
        val answer: (Any) -> Image?,
    ) : Interceptor.Chain {
        override fun withRequest(request: ImageRequest) = Loader(request, size, asked, answer)
        override fun withSize(size: Size) = Loader(request, size, asked, answer)
        override suspend fun proceed(): ImageResult {
            asked.add(request.data)
            val image = answer(request.data) ?: return ErrorResult(null, request, IOException("404"))
            return SuccessResult(image, request, DataSource.NETWORK)
        }
    }

    private fun load(data: Any, answer: (Any) -> Image?): Pair<List<Any>, ImageResult> {
        val asked = ArrayList<Any>()
        val request = ImageRequest.Builder(ContextWrapper(null)).data(data).build()
        val result = runBlocking { CellPictures().intercept(Loader(request, Size(220, 330), asked, answer)) }
        return asked to result
    }

    @Test fun aCellLoadsTheSmallerVersionAlone() {
        val (asked, result) = load(CellPicture(large)) { Picture(220, 330) }
        assertEquals(listOf<Any>(small), asked)
        assertEquals("cell:$large", result.request.memoryCacheKey)
    }

    @Test fun theAddressGivenIsTriedOnceWhenTheSmallerVersionFails() {
        val (asked, result) = load(CellPicture(large)) { if (it == small) null else Picture(220, 330) }
        assertEquals(listOf<Any>(small, large), asked)
        assertTrue(result is SuccessResult)
        assertEquals(listOf<Any>(small, large), load(CellPicture(large)) { null }.first)
    }

    @Test fun aWidePictureThatDoesNotCoverTheCellIsLoadedAsGiven() {
        assertEquals(listOf<Any>(small, large), load(CellPicture(large)) { Picture(342, 192) }.first)
    }

    @Test fun everyOtherAddressIsLoadedAsItIs() {
        val panel = "http://panel.example/a.jpg"
        assertEquals(listOf<Any>(panel), load(CellPicture(panel)) { null }.first)
        assertEquals("a page that asks for the picture itself", listOf<Any>(large), load(large) { Picture(500, 750) }.first)
    }
}
