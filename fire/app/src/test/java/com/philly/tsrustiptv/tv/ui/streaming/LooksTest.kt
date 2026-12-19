package com.philly.tsrustiptv.tv.ui.streaming

import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.FaceSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.fail
import org.junit.Test

/** The look data apart from colour: the registry, timings, focus, wordmark outlines and faces (contract C section 1). */
class LooksTest {
    private val looks = Looks.all + DefaultLook

    @Test fun oneLookPerServiceInServiceOrder() {
        assertEquals(ServiceId.IDS, Looks.ids)
        for (id in ServiceId.IDS) assertSame(id, Looks.get(id)?.id, id)
        assertNull(Looks.get(null))
        assertNull(Looks.get("default"))
        assertNull(Looks.get("NETFLIX"))
    }

    @Test fun timingsAndFocusStayInRange() = check { look ->
        buildList {
            if (look.entrance.durationMs !in 600..1200) add("entrance ${look.entrance.durationMs} ms is outside 600..1200")
            if (look.focus.ms !in 120..260) add("focus ${look.focus.ms} ms is outside 120..260")
            if (look.focus.scale !in 1.0f..1.08f) add("focus scale ${look.focus.scale} is outside 1.0..1.08")
            if (look.shape.cardRadiusDp < 0f || look.shape.buttonRadiusDp < 0f) add("a negative radius")
        }
    }

    @Test fun wordmarksAreDrawable() = check { look ->
        val mark = look.wordmark
        buildList {
            if (mark.viewBoxW <= 0f || mark.viewBoxH <= 0f) add("viewBox ${mark.viewBoxW} x ${mark.viewBoxH} is not positive")
            if (mark.paths.isEmpty() && mark.circles.isEmpty()) add("the wordmark has no parts")
            mark.paths.forEachIndexed { i, p -> pathError(p.d)?.let { add("path $i: $it") } }
            mark.circles.forEachIndexed { i, c -> if (c.r <= 0f) add("circle $i has radius ${c.r}") }
            val usesGradient = mark.paths.any { it.tone == MarkTone.GRADIENT } || mark.circles.any { it.tone == MarkTone.GRADIENT }
            if (usesGradient && look.palette.gradient.size < 2) add("a gradient part with fewer than two gradient stops")
        }
    }

    @Test fun facesHaveOneToThreeFiles() = check { look ->
        listOfNotNull(look.type.face, look.type.numerals).mapNotNull { face: FaceSpec ->
            when {
                face.files.size !in 1..3 -> "face ${face.name} has ${face.files.size} files"
                face.files.map { it.weight }.toSet().size != face.files.size -> "face ${face.name} lists a weight twice"
                else -> null
            }
        }
    }

    @Test fun theTokenizerRejectsWhatIsNotPathData() {
        assertNull(pathError("M0 0h10v10h-10Z"))
        assertNull(pathError("M1.5.5L-2e1,3 10-5a2 2 0 0 1 4 4z"))
        assertEquals("starts with L, not a move", pathError("L0 0"))
        assertEquals("unexpected 'x' at 3", pathError("M0 x0"))
        assertEquals("C takes 6 numbers at a time, got 4", pathError("M0 0C1 2 3 4"))
        assertEquals("empty", pathError(" "))
    }

    /** Runs `errors` on every look and fails once with all of them. */
    private fun check(errors: (LookSpec) -> List<String>) {
        val all = looks.flatMap { look -> errors(look).map { "${look.id}: $it" } }
        if (all.isNotEmpty()) fail(all.joinToString("\n"))
    }

    private companion object {
        val ARITY = mapOf('M' to 2, 'L' to 2, 'T' to 2, 'H' to 1, 'V' to 1, 'C' to 6, 'S' to 4, 'Q' to 4, 'A' to 7, 'Z' to 0)
        val NUMBER = Regex("""[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?""")

        /**
         * Null when `d` is SVG path data: commands MmLlHhVvCcSsQqTtAaZz and numbers, separated by
         * spaces or commas, starting with a move, each command given whole groups of numbers.
         */
        fun pathError(d: String): String? {
            var i = 0
            var command: Char? = null
            var count = 0
            fun closeCommand(): String? {
                val c = command ?: return null
                val n = ARITY.getValue(c.uppercaseChar())
                return when {
                    n == 0 && count > 0 -> "$c takes no numbers, got $count"
                    n > 0 && (count == 0 || count % n != 0) -> "$c takes $n numbers at a time, got $count"
                    else -> null
                }
            }
            while (i < d.length) {
                val ch = d[i]
                when {
                    ch.isWhitespace() || ch == ',' -> i++
                    ch.uppercaseChar() in ARITY -> {
                        closeCommand()?.let { return it }
                        if (command == null && ch.uppercaseChar() != 'M') return "starts with $ch, not a move"
                        command = ch
                        count = 0
                        i++
                    }
                    else -> {
                        val m = NUMBER.matchAt(d, i) ?: return "unexpected '$ch' at $i"
                        if (command == null) return "a number before the first command"
                        count++
                        i = m.range.last + 1
                    }
                }
            }
            if (command == null) return "empty"
            return closeCommand()
        }
    }
}
