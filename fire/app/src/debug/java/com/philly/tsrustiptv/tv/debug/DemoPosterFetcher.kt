// Art for the debug Streaming demo source and the sample, drawn in code (debug builds only).
//
// URLs: tsrdemo://poster/{serviceId}/{n} (2:3, with the title lettered on it the way a poster
// carries it) and tsrdemo://backdrop/{serviceId}/{n} (16:9, no lettering: the featured title sets
// its own name over it). Colours come from the service and n; the composition is one of seven,
// picked by n, so a rail never looks like one tile repeated. No network request, no file.
//
// The lettering is DemoTitles.name(serviceId, n), so anything that shows a tsrdemo poster should
// name its title with the same function.
package com.philly.tsrustiptv.tv.debug

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Shader
import android.graphics.Typeface
import coil3.ImageLoader
import coil3.Uri
import coil3.asImage
import coil3.decode.DataSource
import coil3.fetch.FetchResult
import coil3.fetch.Fetcher
import coil3.fetch.ImageFetchResult
import coil3.pathSegments
import coil3.request.Options
import coil3.size.pxOrElse
import kotlin.math.abs
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/** Invented title names, the same for a (service, n) on every run. Never a real film or series name. */
object DemoTitles {
    // Every name holds one made-up word (head + tail), so no combination can be a real title.
    private val heads = listOf(
        "Quil", "Vess", "Orr", "Tal", "Kest", "Bryn", "Dun", "Cor", "Vey", "Zan",
        "Pell", "Rho", "Fen", "Lun", "Gar", "Ims", "Thal", "Wex", "Yor", "Nim",
    )
    private val tails = listOf(
        "lon", "mark", "wyn", "dra", "ova", "eth", "ara", "mont",
        "iss", "oro", "ane", "holt", "vik", "enna", "ust", "yle",
    )
    private val nouns = listOf(
        "Bay", "Hollow", "Signal", "Protocol", "Harbor", "Circuit", "Station", "Ledger", "Run", "Divide",
        "Frontier", "Garden", "Archive", "Tide", "Ridge", "Keep", "Orbit", "Line", "Pact", "Engine",
    )
    private const val SPACE = 20 * 16 * 20

    /** The made-up word, the noun and the combination index of title [n]. */
    private fun parts(serviceId: String, n: Int): Triple<String, String, Int> {
        val salt = abs(serviceId.hashCode()) % SPACE
        // 37 is prime to SPACE, so n = 0 until SPACE - 1 gives distinct names within a service.
        val c = ((n.toLong() * 37 + salt) % SPACE).toInt()
        val word = heads[c % 20] + tails[(c / 20) % 16]
        val noun = nouns[(c / 320) % 20]
        return Triple(word, noun, c)
    }

    /** The made-up word of title [n] of [serviceId], also good as a place name in invented plots. */
    fun word(serviceId: String, n: Int): String = parts(serviceId, n).first

    /** The title of sample or demo title [n] of [serviceId]. */
    fun name(serviceId: String, n: Int): String {
        val (word, noun, c) = parts(serviceId, n)
        return when (c % 5) {
            0 -> "The $word $noun"
            1 -> "$noun of $word"
            2 -> "$word: The $noun"
            else -> "$word $noun"
        }
    }
}

/**
 * Draws tsrdemo:// posters and backdrops. Registered by the debug DebugSources.images.
 *
 * Drawn at the size the request asks for, never larger than the full picture: the image loader
 * does not resample a bitmap a fetcher hands over, so a full-size drawing for every 110 dp card
 * and every 6x9 colour field cost drawing time, memory and an upload to the GPU of four to fifty
 * times the pixels the screen shows.
 */
class DemoPosterFetcher(
    private val backdrop: Boolean,
    private val serviceId: String,
    private val n: Int,
    private val options: Options,
) : Fetcher {
    override suspend fun fetch(): FetchResult {
        val (w, h) = if (backdrop) DemoArt.BACKDROP_W to DemoArt.BACKDROP_H else DemoArt.POSTER_W to DemoArt.POSTER_H
        val scale = scaleFor(options.size.width.pxOrElse { -1 }, options.size.height.pxOrElse { -1 }, w, h)
        val bitmap = if (backdrop) DemoArt.backdrop(serviceId, n, scale) else DemoArt.poster(serviceId, n, scale)
        return ImageFetchResult(image = bitmap.asImage(), isSampled = scale < 1f, dataSource = DataSource.MEMORY)
    }

    class Factory : Fetcher.Factory<Uri> {
        override fun create(data: Uri, options: Options, imageLoader: ImageLoader): Fetcher? {
            if (data.scheme != "tsrdemo") return null
            val kind = data.authority ?: return null
            val segments = data.pathSegments
            if (kind != "poster" && kind != "backdrop" || segments.size != 2) return null
            val n = segments[1].toIntOrNull() ?: return null
            return DemoPosterFetcher(kind == "backdrop", segments[0], n, options)
        }
    }

    companion object {
        /**
         * The scale that covers a `tw` x `th` box with a `w` x `h` picture (cards crop to fill), at
         * most 1. A side the request leaves open (-1) does not count; with both open it is 1.
         */
        fun scaleFor(tw: Int, th: Int, w: Int, h: Int): Float {
            val sx = if (tw > 0) tw.toFloat() / w else 0f
            val sy = if (th > 0) th.toFloat() / h else 0f
            val s = max(sx, sy)
            return if (s <= 0f) 1f else min(1f, s)
        }
    }
}

/** The drawing itself: a service hue, one of seven compositions, and for posters the lettering. */
internal object DemoArt {
    const val POSTER_W = 360
    const val POSTER_H = 540
    const val BACKDROP_W = 960
    const val BACKDROP_H = 540

    /** A starting hue per service, near its own colour, so a service's rails read as one family. */
    private fun baseHue(serviceId: String): Float = when (serviceId) {
        "netflix" -> 356f
        "disney-plus" -> 222f
        "apple-tv-plus" -> 250f
        "prime-video" -> 198f
        "hbo-max" -> 268f
        "hulu" -> 142f
        "paramount-plus" -> 214f
        "peacock" -> 42f
        "showtime" -> 2f
        "discovery-plus" -> 206f
        "crunchyroll" -> 24f
        "viaplay" -> 328f
        else -> (abs(serviceId.hashCode()) % 360).toFloat()
    }

    /** A small deterministic generator, so the same title always draws the same picture. */
    private class Dice(seed: Long) {
        private var s = seed xor 0x5DEECE66DL
        fun next(): Float {
            s = (s * 0x5DEECE66DL + 0xBL) and ((1L shl 48) - 1)
            return (s ushr 24).toFloat() / (1L shl 24).toFloat()
        }
        fun range(a: Float, b: Float) = a + (b - a) * next()
    }

    private fun hsv(h: Float, s: Float, v: Float, a: Int = 255): Int =
        Color.HSVToColor(a, floatArrayOf(((h % 360f) + 360f) % 360f, s.coerceIn(0f, 1f), v.coerceIn(0f, 1f)))

    /** A canvas of the picture's full size in units, drawing into a bitmap `scale` times as large. */
    private fun canvas(w: Int, h: Int, scale: Float): Pair<Bitmap, Canvas> {
        val bmp = Bitmap.createBitmap(max(1, ceil(w * scale).toInt()), max(1, ceil(h * scale).toInt()), Bitmap.Config.ARGB_8888)
        val c = Canvas(bmp)
        c.scale(bmp.width.toFloat() / w, bmp.height.toFloat() / h)
        return bmp to c
    }

    fun poster(serviceId: String, n: Int, scale: Float = 1f): Bitmap {
        val (bmp, c) = canvas(POSTER_W, POSTER_H, scale)
        paintScene(c, POSTER_W.toFloat(), POSTER_H.toFloat(), serviceId, n)
        letter(c, POSTER_W.toFloat(), POSTER_H.toFloat(), DemoTitles.name(serviceId, n), serviceId, n)
        return bmp
    }

    fun backdrop(serviceId: String, n: Int, scale: Float = 1f): Bitmap {
        val (bmp, c) = canvas(BACKDROP_W, BACKDROP_H, scale)
        val w = BACKDROP_W.toFloat()
        val h = BACKDROP_H.toFloat()
        paintScene(c, w, h, serviceId, n)
        // A soft vignette, as a still from a film would have.
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        p.shader = RadialGradient(w * 0.6f, h * 0.45f, w * 0.75f, Color.TRANSPARENT, Color.argb(170, 0, 0, 0), Shader.TileMode.CLAMP)
        c.drawRect(0f, 0f, w, h, p)
        return bmp
    }

    private fun paintScene(c: Canvas, w: Float, h: Float, serviceId: String, n: Int) {
        val d = Dice(serviceId.hashCode().toLong() * 7919L + n)
        val hue = baseHue(serviceId) + d.range(-34f, 34f)
        val accent = hue + d.range(120f, 200f)
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        // Sky or ground: a vertical gradient from a deep to a lighter tone of the hue.
        p.shader = LinearGradient(0f, 0f, 0f, h, hsv(hue, 0.75f, 0.22f), hsv(hue + 18f, 0.55f, d.range(0.55f, 0.8f)), Shader.TileMode.CLAMP)
        c.drawRect(0f, 0f, w, h, p)
        p.shader = null
        val u = min(w, h)
        when (n % 7) {
            0 -> { // a sun over layered hills
                p.color = hsv(accent, 0.45f, 1f)
                c.drawCircle(w * d.range(0.3f, 0.7f), h * 0.42f, u * d.range(0.18f, 0.28f), p)
                for (layer in 0 until 3) {
                    p.color = hsv(hue, 0.6f, 0.30f - layer * 0.08f)
                    val base = h * (0.55f + layer * 0.12f)
                    val path = Path().apply {
                        moveTo(0f, h)
                        lineTo(0f, base)
                        var x = 0f
                        while (x < w) {
                            val step = w * d.range(0.12f, 0.25f)
                            quadTo(x + step / 2, base - u * d.range(0.04f, 0.16f), x + step, base + u * d.range(-0.03f, 0.03f))
                            x += step
                        }
                        lineTo(w, h)
                        close()
                    }
                    c.drawPath(path, p)
                }
            }
            1 -> { // offset concentric rings
                val cx = w * d.range(0.25f, 0.75f)
                val cy = h * d.range(0.25f, 0.55f)
                p.style = Paint.Style.STROKE
                for (i in 9 downTo 1) {
                    p.strokeWidth = u * 0.025f
                    p.color = hsv(if (i % 2 == 0) accent else hue, 0.55f, 0.5f + i * 0.05f, 200)
                    c.drawCircle(cx + i * u * 0.012f, cy, u * 0.07f * i, p)
                }
                p.style = Paint.Style.FILL
            }
            2 -> { // diagonal bands
                c.save()
                c.rotate(d.range(-35f, -20f), w / 2, h / 2)
                var y = -h
                var i = 0
                while (y < h * 2) {
                    val band = u * d.range(0.06f, 0.2f)
                    p.color = hsv(if (i % 3 == 0) accent else hue + i * 9f, 0.6f, d.range(0.35f, 0.85f), 220)
                    c.drawRect(-w, y, w * 2, y + band, p)
                    y += band + u * d.range(0.02f, 0.1f)
                    i++
                }
                c.restore()
            }
            3 -> { // jagged mountains under a moon
                p.color = hsv(accent, 0.15f, 0.95f)
                c.drawCircle(w * d.range(0.2f, 0.8f), h * 0.2f, u * 0.08f, p)
                for (layer in 0 until 4) {
                    p.color = hsv(hue + layer * 6f, 0.5f, 0.55f - layer * 0.12f)
                    val base = h * (0.5f + layer * 0.1f)
                    val path = Path().apply {
                        moveTo(0f, h)
                        lineTo(0f, base)
                        var x = 0f
                        while (x < w) {
                            val step = w * d.range(0.08f, 0.2f)
                            lineTo(x + step / 2, base - u * d.range(0.05f, 0.3f))
                            lineTo(x + step, base)
                            x += step
                        }
                        lineTo(w, h)
                        close()
                    }
                    c.drawPath(path, p)
                }
            }
            4 -> { // a halftone field around one large disc
                val cx = w * d.range(0.3f, 0.7f)
                val cy = h * d.range(0.3f, 0.5f)
                p.color = hsv(accent, 0.6f, 0.9f)
                c.drawCircle(cx, cy, u * 0.3f, p)
                val gap = u * 0.06f
                var y = gap / 2
                while (y < h) {
                    var x = gap / 2
                    while (x < w) {
                        val dist = kotlin.math.hypot((x - cx).toDouble(), (y - cy).toDouble()).toFloat()
                        val r = max(0.6f, gap * 0.45f * (1f - min(1f, dist / (u * 0.9f))))
                        p.color = hsv(hue, 0.3f, 0.95f, 120)
                        c.drawCircle(x, y, r, p)
                        x += gap
                    }
                    y += gap
                }
            }
            5 -> { // a skyline with lit windows
                p.color = hsv(accent, 0.5f, 0.95f)
                c.drawCircle(w * d.range(0.15f, 0.85f), h * 0.25f, u * 0.1f, p)
                var x = 0f
                while (x < w) {
                    val bw = w * d.range(0.07f, 0.16f)
                    val top = h * d.range(0.3f, 0.65f)
                    p.color = hsv(hue, 0.5f, d.range(0.12f, 0.25f))
                    c.drawRect(x, top, x + bw - 2f, h, p)
                    p.color = hsv(accent + 20f, 0.4f, 1f, 190)
                    var wy = top + u * 0.03f
                    while (wy < h - u * 0.03f) {
                        var wx = x + u * 0.02f
                        while (wx < x + bw - u * 0.04f) {
                            if (d.next() > 0.55f) c.drawRect(wx, wy, wx + u * 0.018f, wy + u * 0.025f, p)
                            wx += u * 0.04f
                        }
                        wy += u * 0.05f
                    }
                    x += bw
                }
            }
            else -> { // overlapping soft lights
                repeat(9) {
                    val r = u * d.range(0.1f, 0.35f)
                    val cx = w * d.range(0f, 1f)
                    val cy = h * d.range(0f, 0.8f)
                    p.shader = RadialGradient(cx, cy, r, hsv(if (it % 2 == 0) accent else hue + 30f, 0.5f, 1f, 200), Color.TRANSPARENT, Shader.TileMode.CLAMP)
                    c.drawCircle(cx, cy, r, p)
                }
                p.shader = null
            }
        }
    }

    /** The title across the lower third, with a billing block under it, as a theatrical poster sets it. */
    private fun letter(c: Canvas, w: Float, h: Float, title: String, serviceId: String, n: Int) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG)
        // Darken the bottom so the lettering reads over any scene.
        p.shader = LinearGradient(0f, h * 0.45f, 0f, h, Color.TRANSPARENT, Color.argb(225, 0, 0, 0), Shader.TileMode.CLAMP)
        c.drawRect(0f, h * 0.45f, w, h, p)
        p.shader = null

        val margin = w * 0.08f
        val maxW = w - margin * 2
        val text = Paint(Paint.ANTI_ALIAS_FLAG)
        text.color = Color.WHITE
        text.typeface = when (n % 3) {
            0 -> Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
            1 -> Typeface.create(Typeface.SERIF, Typeface.BOLD)
            else -> Typeface.create("sans-serif-condensed", Typeface.BOLD)
        }
        text.textAlign = Paint.Align.CENTER
        text.letterSpacing = if (n % 3 == 1) 0.02f else 0.06f
        val lines = wrap(title.uppercase(), text, maxW, w * 0.13f)
        val size = text.textSize
        val billing = h * 0.86f
        var y = billing - h * 0.03f - (lines.size - 1) * size * 1.05f
        // A thin rule above the title in the service's family of colours.
        val rule = Paint(Paint.ANTI_ALIAS_FLAG)
        rule.color = hsv(baseHue(serviceId), 0.55f, 0.95f)
        c.drawRect(w / 2 - w * 0.08f, y - size * 1.15f, w / 2 + w * 0.08f, y - size * 1.15f + 3f, rule)
        for (line in lines) {
            c.drawText(line, w / 2, y, text)
            y += size * 1.05f
        }
        // The billing block: two rows of fine strokes standing in for credits, never real words.
        val credit = Paint(Paint.ANTI_ALIAS_FLAG)
        credit.color = Color.argb(150, 255, 255, 255)
        val d = Dice(n * 31L + 7)
        for (row in 0 until 2) {
            var x = margin
            val cy = billing + row * h * 0.025f
            while (x < w - margin) {
                val len = w * d.range(0.03f, 0.09f)
                c.drawRect(x, cy, min(x + len, w - margin), cy + h * 0.007f, credit)
                x += len + w * 0.015f
            }
        }
    }

    /** Fits [s] into at most three lines of [maxW], shrinking the type from [start] when needed. */
    private fun wrap(s: String, p: Paint, maxW: Float, start: Float): List<String> {
        var size = start
        while (true) {
            p.textSize = size
            val lines = ArrayList<String>()
            var line = ""
            for (word in s.split(' ')) {
                val trial = if (line.isEmpty()) word else "$line $word"
                if (p.measureText(trial) <= maxW || line.isEmpty()) line = trial else { lines.add(line); line = word }
            }
            if (line.isNotEmpty()) lines.add(line)
            if ((lines.size <= 3 && lines.all { p.measureText(it) <= maxW }) || size < 12f) return lines
            size *= 0.9f
        }
    }
}
