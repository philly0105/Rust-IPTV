// The size a poster cell asks TMDB's image server for. Panels hand out its addresses for most films
// and series, usually for a picture several times the size of a cell. Any other address is the
// panel's own business and stays as it is.
package com.philly.tsrustiptv.core

object PosterSize {
    /** The widths the server keeps every poster in, besides the original. */
    private val widths = intArrayOf(92, 154, 185, 342, 500, 780)

    /** How far a focused card grows at most (docs/design.md, Motion), in percent. */
    private const val GROWN = 108

    /** Scheme, host and "/t/p/", the size, the file. */
    private val address = Regex("(https?://image\\.tmdb\\.org/t/p/)([^/]+)(/.+)", RegexOption.IGNORE_CASE)

    /** "w500", or a size the server crops to: "w600_and_h900_bestv2". */
    private val sized = Regex("w(\\d{1,5})(?:_and_h(\\d{1,5})(?:_[a-z0-9]+)*)?")

    /**
     * The address of the smallest version of the poster at `url` that covers a cell of `width` x
     * `height` pixels, grown by focus too; null when `url` is not TMDB's, names a size this does
     * not know, or asks for no more than that already. A version cropped to anything but 2:3 is
     * not the whole poster, so it stays.
     */
    fun smaller(url: String, width: Int, height: Int): String? {
        if (width <= 0 || height <= 0) return null
        val (server, size, file) = address.matchEntire(url)?.destructured ?: return null
        val asked = if (size == "original") {
            Int.MAX_VALUE
        } else {
            val (w, h) = sized.matchEntire(size)?.destructured ?: return null
            if (h.isNotEmpty() && h.toInt() * 2 != w.toInt() * 3) return null
            w.toInt()
        }
        val fits = widths.firstOrNull { it * 100 >= width * GROWN && it * 150 >= height * GROWN } ?: return null
        return if (fits < asked) "${server}w$fits$file" else null
    }
}
