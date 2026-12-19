package com.philly.tsrustiptv.tv.ui.streaming.look

import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.math.roundToInt

/**
 * WCAG 2.x contrast on sRGB colours given as 0xAARRGGBB. A colour with alpha below 1 is composited
 * over the colour it sits on before the ratio is taken, so a translucent band is judged as drawn.
 * Plain Kotlin: the look tests run it on the JVM.
 */
object Contrast {
    /** Relative luminance, 0 (black) to 1 (white). Alpha is ignored; composite first with [over]. */
    fun luminance(argb: Long): Double {
        fun channel(shift: Int): Double {
            val c = ((argb shr shift) and 0xFF).toDouble() / 255.0
            return if (c <= 0.04045) c / 12.92 else ((c + 0.055) / 1.055).pow(2.4)
        }
        return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0)
    }

    /** `top` drawn over `under` (sRGB alpha blending), as an opaque colour. */
    fun over(top: Long, under: Long): Long {
        val a = ((top shr 24) and 0xFF).toDouble() / 255.0
        if (a >= 1.0) return top or 0xFF000000L
        val base = if (((under shr 24) and 0xFF) < 0xFF) over(under, 0xFF000000L) else under
        fun mix(shift: Int): Long {
            val t = ((top shr shift) and 0xFF).toDouble()
            val u = ((base shr shift) and 0xFF).toDouble()
            return (t * a + u * (1 - a)).roundToInt().coerceIn(0, 255).toLong() shl shift
        }
        return 0xFF000000L or mix(16) or mix(8) or mix(0)
    }

    /**
     * The contrast ratio of `a` on `b`, 1 to 21. `b` is composited over black when translucent and
     * `a` over `b`, which is how they reach the screen.
     */
    fun ratio(a: Long, b: Long): Double {
        val under = over(b, 0xFF000000L)
        val la = luminance(over(a, under))
        val lb = luminance(under)
        return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)
    }
}
