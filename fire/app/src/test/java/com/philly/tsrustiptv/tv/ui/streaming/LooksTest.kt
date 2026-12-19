package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.em
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.ui.streaming.look.ActiveLook
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.FaceFile
import com.philly.tsrustiptv.tv.ui.streaming.look.FaceSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.LookCaps
import com.philly.tsrustiptv.tv.ui.streaming.look.LookLevel
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.LookType
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.buttonSpacing
import com.philly.tsrustiptv.tv.ui.streaming.look.trackingOf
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

    /**
     * Which text each look sets in capitals, from the desktop's design of the service (its
     * theme.css `text-transform: uppercase` rules): a change to a look file shows up here.
     */
    @Test fun capitalsFollowTheDesktop() {
        val none = LookCaps.NONE
        val expected = mapOf(
            "netflix" to LookCaps(kicker = true, trackingEm = 0.28f),
            "disney-plus" to LookCaps(kicker = true, buttons = true, brands = true, trackingEm = 0.12f, buttonTrackingEm = 0.12f),
            "apple-tv-plus" to none,
            "prime-video" to none,
            "hbo-max" to none,
            "hulu" to LookCaps(kicker = true, buttons = true, headings = true, brands = true, trackingEm = 0.14f, buttonTrackingEm = 0.1f),
            "paramount-plus" to LookCaps(buttons = true, buttonTrackingEm = 0.08f),
            "peacock" to none,
            "showtime" to LookCaps(
                kicker = true, buttons = true, headings = true, brands = true, titles = true, captions = true, trackingEm = 0.1f,
                buttonTrackingEm = 0.12f,
            ),
            "discovery-plus" to none,
            "crunchyroll" to LookCaps(buttons = true, buttonTrackingEm = 0.04f),
            "viaplay" to LookCaps(kicker = true, trackingEm = 0.12f),
        )
        assertEquals(ServiceId.IDS.toSet(), expected.keys)
        for (look in Looks.all) assertEquals(look.id, expected.getValue(look.id), look.type.capitals)
        assertEquals(none, DefaultLook.type.capitals)
    }

    /**
     * The letter spacing each look's capitalised buttons are drawn with, in em, from the desktop's
     * `[data-svc='action']` rules in theme.css; 0 where the buttons are not in capitals. Hulu and
     * Showtime space their buttons apart from their other labels (0.1 beside 0.14, 0.12 beside 0.1).
     */
    @Test fun buttonsTakeTheDesktopsLetterSpacing() {
        val expected = mapOf(
            "netflix" to 0f,
            "disney-plus" to 0.12f,
            "apple-tv-plus" to 0f,
            "prime-video" to 0f,
            "hbo-max" to 0f,
            "hulu" to 0.1f,
            "paramount-plus" to 0.08f,
            "peacock" to 0f,
            "showtime" to 0.12f,
            "discovery-plus" to 0f,
            "crunchyroll" to 0.04f,
            "viaplay" to 0f,
        )
        assertEquals(ServiceId.IDS.toSet(), expected.keys)
        for (look in Looks.all) {
            val drawn = ActiveLook(look, LookLevel.FULL).buttonSpacing()
            val em = expected.getValue(look.id)
            if (em == 0f) {
                assertEquals(look.id, TextUnit.Unspecified, drawn)
            } else {
                assertEquals(look.id, em.em, drawn)
            }
            // The other labels keep the shared value.
            val caps = look.type.capitals
            assertEquals(look.id, caps.trackingEm, caps.trackingOf(TextPart.HEADING))
            assertEquals(look.id, 0f, caps.trackingOf(TextPart.TITLE))
            assertEquals(look.id, 0f, caps.trackingOf(TextPart.CAPTION))
        }
        assertEquals(TextUnit.Unspecified, (null as ActiveLook?).buttonSpacing())
    }

    /** A look that gives its buttons no value of their own spaces them like its other labels. */
    @Test fun buttonSpacingFallsBackToTheShared() {
        assertEquals(0.12f, LookCaps(buttons = true, trackingEm = 0.12f).trackingOf(TextPart.BUTTON))
        assertEquals(0.08f, LookCaps(buttons = true, trackingEm = 0.12f, buttonTrackingEm = 0.08f).trackingOf(TextPart.BUTTON))
        assertEquals(0f, LookCaps(buttons = true, trackingEm = 0.12f, buttonTrackingEm = 0f).trackingOf(TextPart.BUTTON))
    }

    /** Hulu, the case that asked for it: labels in capitals, titles as written. */
    @Test fun labelsAndTitlesAreApart() {
        val hulu = Looks.get("hulu")!!.type.capitals
        assertEquals(true, hulu.kicker && hulu.buttons && hulu.headings)
        assertEquals(false, hulu.titles)
        assertEquals(false, hulu.captions)
    }

    /** A look that sets only the old switch draws as it always did: every heading, button and title, no captions. */
    @Test fun capsAloneKeepsItsOldMeaning() {
        assertEquals(LookCaps.NONE, LookType(face = null).capitals)
        assertEquals(LookCaps(kicker = true, buttons = true, headings = true, brands = true, titles = true), LookType(face = null, caps = true).capitals)
        assertEquals(LookCaps(buttons = true), LookType(face = null, caps = true, capitals = LookCaps(buttons = true)).capitals)
    }

    /** Rank numerals of the four looks with a numbered top row, from the desktop's rank-numeral rules. */
    @Test fun numeralsFollowTheDesktop() {
        val expected = mapOf(
            "netflix" to (0xFF808080 to 400),
            "apple-tv-plus" to (0xFF808085 to 800),
            "prime-video" to (0xFFAFB9C3 to 900),
            "hbo-max" to (0xFFB9B5D8 to 800),
        )
        for (look in Looks.all) {
            val (colour, weight) = expected[look.id] ?: (null to 700)
            assertEquals("${look.id} numeral colour", colour, look.palette.numeral)
            assertEquals("${look.id} numeral weight", weight, look.type.numeralsWeight)
        }
    }

    /** The numerals draw in a weight their face ships, so Android never thickens one of its own. */
    @Test fun numeralsTakeAWeightTheirFaceShips() = check { look ->
        val face = look.type.numerals ?: look.type.face ?: return@check emptyList()
        val drawn = face.nearestWeight(look.type.numeralsWeight)
        if (face.files.none { it.weight == drawn }) listOf("numerals at $drawn, which ${face.name} does not ship") else emptyList()
    }

    @Test fun theNearestWeightIsTheHeavierOnATie() {
        val one = FaceSpec("one", listOf(FaceFile(0, 400)))
        assertEquals(400, one.nearestWeight(700))
        assertEquals(400, one.nearestWeight(100))
        val two = FaceSpec("two", listOf(FaceFile(0, 600), FaceFile(1, 800)))
        assertEquals(800, two.nearestWeight(900))
        assertEquals(800, two.nearestWeight(700))
        assertEquals(600, two.nearestWeight(650))
        assertEquals(600, two.nearestWeight(400))
        assertEquals(700, FaceSpec("none", emptyList()).nearestWeight(700))
        // Netflix asks Bebas Neue for 400, the one weight it has.
        assertEquals(400, Looks.get("netflix")!!.type.numerals!!.nearestWeight(Looks.get("netflix")!!.type.numeralsWeight))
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
