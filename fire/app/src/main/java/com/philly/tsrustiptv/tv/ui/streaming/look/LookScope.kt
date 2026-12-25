// A service look as Compose values. A route names its look (Route.lookId); the shell wraps the
// screen, its footer, dialogs and toast in LookScope, which applies the look level setting:
//
//     LookScope(route.lookId()) { ServiceScreen(route) }
//     val look = LocalServiceLook.current            // null outside a service
//     Text(name, style = look?.display() ?: Tsr.type.display)
package com.philly.tsrustiptv.tv.ui.streaming.look

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ProvidableCompositionLocal
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.isSpecified
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrColors
import com.philly.tsrustiptv.tv.ui.TsrLook
import com.philly.tsrustiptv.tv.ui.TsrScope

/** How much of a look a service page takes on (Settings > Streaming > Service looks). */
enum class LookLevel(val id: String) {
    FULL("full"), COLORS("colors"), OFF("off");

    companion object {
        /** The level of a `streamingLook` setting value; Full for anything unknown. */
        fun of(id: String): LookLevel = entries.firstOrNull { it.id == id } ?: FULL
    }
}

/**
 * The look a Streaming screen draws in, resolved for the look level: below Full the parts that
 * shape the page (face, type sizes, radii, card kinds, the featured variant) fall back to the
 * plain service page's (DefaultLook), and at Off the colours are the app's. `pageFg` is the text colour of the page the wordmark sits
 * on: the look's at Full and Colours, the app theme's at Off (LookScope passes it).
 */
class ActiveLook(val spec: LookSpec, val level: LookLevel, pageFg: Color = Color(spec.palette.fg)) {
    private val full = level == LookLevel.FULL
    private val colored = level != LookLevel.OFF

    val cardKind: CardKind = if (full) spec.shape.cardKind else CardKind.POSTER
    val continueKind: CardKind = if (full) spec.shape.continueKind else CardKind.POSTER
    val featured: FeaturedVariant = if (full) spec.featured else FeaturedVariant.BILLBOARD

    /** Below Full every card keeps its title line, as the app's own posters do. */
    val caption: CaptionMode = if (full) spec.focus.caption else CaptionMode.ALWAYS
    val cardShape: Shape = RoundedCornerShape((if (full) spec.shape.cardRadiusDp else DEFAULT_RADIUS).dp)
    val restBorder: Color? = if (full) spec.shape.restBorder?.let(::Color) else null

    /** Null at Colours and Off: the app's face. */
    val face: FontFamily? = if (full) spec.type.face?.family() else null
    private val numeralsFace: FaceSpec? = spec.type.numerals ?: spec.type.face
    val numerals: FontFamily? = if (full) numeralsFace?.family() else null

    /** The numerals' weight: the look's, moved to the nearest the numerals face ships. */
    val numeralsWeight: FontWeight =
        FontWeight(if (full) numeralsFace?.nearestWeight(spec.type.numeralsWeight) ?: spec.type.numeralsWeight else DEFAULT_NUMERALS_WEIGHT)

    /** The numerals' outline colour; null keeps the page's fgMuted. Numbered rows draw at Full only. */
    val numeralColor: Color? = if (full) spec.palette.numeral?.let(::Color) else null

    /** Which text is in capitals: the look's at Full, none below it, as with the face. */
    val capitals: LookCaps = if (full) spec.type.capitals else LookCaps.NONE

    /** Wall tiles keep the brand colours at every level. */
    val brand: Color = Color(spec.palette.brand)
    val brandInk: Color = Color(spec.palette.brandInk)
    val wordmarkInk: Color = if (colored) Color(spec.palette.fg) else pageFg
    val wordmarkMark: Color = if (colored) Color(spec.palette.mark) else pageFg

    /** Empty at Off, so a gradient part of the wordmark draws in `wordmarkMark` like the rest. */
    val gradient: List<Color> = if (colored) spec.palette.gradient.map(::Color) else emptyList()

    private val displayStyle = style(Tsr.type.display, spec.type.displaySp, spec.type.displayWeight, 38f / 32f)
    private val headlineStyle = style(Tsr.type.headline, spec.type.headlineSp, spec.type.displayWeight, 30f / 24f)
    private val titleStyle = style(Tsr.type.title, spec.type.titleSp, spec.type.titleWeight, 23f / 18f)

    /** Title and heading styles: the look's face, sizes and tracking at Full, `Tsr.type` below it. */
    fun display(): TextStyle = displayStyle
    fun headline(): TextStyle = headlineStyle
    fun title(): TextStyle = titleStyle

    private fun style(base: TextStyle, sp: Float, weight: Int, leading: Float): TextStyle =
        if (!full) {
            base
        } else {
            base.copy(
                fontFamily = face ?: base.fontFamily,
                fontSize = sp.sp,
                lineHeight = (sp * leading).sp,
                fontWeight = FontWeight(weight),
                letterSpacing = spec.type.trackingEm.em,
            )
        }

    private companion object {
        /** DefaultLook's corner radius, for cards and buttons below Full. */
        const val DEFAULT_RADIUS = 8f

        /** What rank numerals were drawn in before a look could say. */
        const val DEFAULT_NUMERALS_WEIGHT = 700
    }
}

/** The kinds of text a look may set in capitals (LookCaps). */
enum class TextPart { KICKER, BUTTON, HEADING, BRAND, TITLE, CAPTION }

/** Whether the look sets `part` in capitals. */
fun LookCaps.of(part: TextPart): Boolean = when (part) {
    TextPart.KICKER -> kicker
    TextPart.BUTTON -> buttons
    TextPart.HEADING -> headings
    TextPart.BRAND -> brands
    TextPart.TITLE -> titles
    TextPart.CAPTION -> captions
}

/**
 * `text` in the capitals the look gives `part`, unchanged outside a service or below Full. The one
 * place screens and title pages ask, so a look's data alone decides it.
 */
fun ActiveLook?.cased(part: TextPart, text: String): String =
    if (this != null && capitals.of(part)) text.uppercase() else text

/**
 * The letter spacing, in em, the look gives `part` when set in capitals: buttons take their own
 * value where the look sets one, every other tracked label the shared one. Titles and captions
 * take none, so 0.
 */
fun LookCaps.trackingOf(part: TextPart): Float = when (part) {
    TextPart.TITLE, TextPart.CAPTION -> 0f
    TextPart.BUTTON -> buttonTrackingEm ?: trackingEm
    else -> trackingEm
}

/**
 * `style` with the look's letter spacing when it sets `part` in tracked capitals, else as it is.
 * The kicker, headings, brand names and buttons are tracked, as the desktop tracks its capitalised
 * labels, buttons by their own value where the desktop gives them one. Titles keep the face's own
 * spacing, and a caption, a line of 110 dp, would lose a word to it.
 */
fun ActiveLook?.tracked(part: TextPart, style: TextStyle): TextStyle {
    val caps = this?.capitals ?: return style
    val em = caps.trackingOf(part)
    if (!caps.of(part) || em == 0f) return style
    return style.copy(letterSpacing = em.em)
}

/**
 * The letter spacing a button label takes: the look's when it sets buttons in tracked capitals,
 * else Unspecified, which leaves the button as the app draws it.
 */
fun ActiveLook?.buttonSpacing(): TextUnit = tracked(TextPart.BUTTON, TextStyle.Default).letterSpacing

/**
 * The tracking of one row of ActionButtons. Tracked capitals are wider, and a title page's row of
 * four buttons can run out of room (Disney+'s "Mark as watched" lost its end). When any label of
 * the row is cut, the whole row drops the tracking together, so the labels stay alike and whole.
 *
 *     val tracking = look.rememberButtonTracking()
 *     ActionButton(label, onClick, letterSpacing = tracking.spacing, onLabelCut = tracking::cut)
 */
@Stable
class ButtonTracking internal constructor(private val wanted: TextUnit) {
    private var fits by mutableStateOf(true)

    /** The spacing to draw the row's labels with. */
    val spacing: TextUnit get() = if (fits) wanted else TextUnit.Unspecified

    /** A label of the row ended in an ellipsis. */
    fun cut() {
        if (wanted.isSpecified) fits = false
    }
}

/** The tracking of a row of buttons on a service page or a title page; kept while the look stays. */
@Composable
fun ActiveLook?.rememberButtonTracking(): ButtonTracking {
    val spacing = buttonSpacing()
    return remember(spacing) { ButtonTracking(spacing) }
}

/** The resolved look of the Streaming screen being composed; null outside a service. */
val LocalServiceLook: ProvidableCompositionLocal<ActiveLook?> = staticCompositionLocalOf { null }

/**
 * Provides the look named by `lookId` for `content`. At Full and Colours: the look's TsrColors and
 * TsrLook through TsrScope, and LocalServiceLook. At Off: LocalServiceLook only, so screens still
 * know the wordmark and card kinds while colours and focus stay the app theme's. A null or unknown
 * id composes `content` as it is, so every other screen keeps exactly today's tree.
 */
@Composable
fun LookScope(lookId: String?, content: @Composable () -> Unit) {
    val spec = Looks.get(lookId)
    if (spec == null) {
        content()
        return
    }
    val store = App.get().store
    val change by store.changes.collectAsState()
    val level = remember(change) { LookLevel.of(store.str("streamingLook")) }
    val pageFg = Tsr.colors.fg
    val active = remember(spec, level, pageFg) { ActiveLook(spec, level, pageFg) }
    if (level == LookLevel.OFF) {
        CompositionLocalProvider(LocalServiceLook provides active, content = content)
    } else {
        val colors = remember(spec) { spec.toTsrColors() }
        val look = remember(spec, level) { if (level == LookLevel.FULL) spec.toTsrLook() else spec.toColorsLook() }
        TsrScope(colors, look) {
            CompositionLocalProvider(LocalServiceLook provides active, content = content)
        }
    }
}

/**
 * The look's palette as the app's colour tokens. Every look is dark. What a look does not name (the
 * solid button, dark pills, the focus ring) falls back to its accent and surfaces.
 */
fun LookSpec.toTsrColors(): TsrColors = with(palette) {
    TsrColors(
        bg = Color(bg),
        surface = Color(surface),
        surface2 = Color(surface2),
        surface3 = Color(surface3),
        selected = Color(selected),
        edge = Color(edge),
        fg = Color(fg),
        fgMuted = Color(fgMuted),
        fgSubtle = Color(fgSubtle),
        accent = Color(accent),
        accentFg = Color(accentFg),
        accentText = Color(accentText),
        danger = Color(danger),
        success = Color(success),
        live = Color(live),
        scrim = Color(scrim),
        plate = Color(plate),
        onImage = Color(onImage),
        onImageMuted = Color(onImageMuted),
    )
}

/**
 * The look's shapes, focus motion, band, halo and face at Full. OUTLINE draws the ring and band
 * only; GLOW adds the halo without growth; GROW grows to the look's scale with the halo.
 */
fun LookSpec.toTsrLook(): TsrLook = TsrLook(
    radius = shape.cardRadiusDp.dp,
    buttonRadius = shape.buttonRadiusDp.dp,
    focusMs = focus.ms,
    focusScale = if (focus.kind == FocusKind.GROW) focus.scale else 1f,
    halo = focus.kind != FocusKind.OUTLINE,
    haloColor = palette.glow?.let(::Color),
    ringBand = Color(palette.band),
    display = type.face?.family(),
    ringGap = null,
    pills = false,
)

/** At Colours: the look's band and glow over the plain service page's radii, growth and timing (DefaultLook). */
private fun LookSpec.toColorsLook(): TsrLook = DefaultLook.toTsrLook().copy(
    haloColor = palette.glow?.let(::Color),
    ringBand = Color(palette.band),
)

/** The bundled face as a Compose family, one Font per static file. */
fun FaceSpec.family(): FontFamily = FontFamily(files.map { Font(it.res, FontWeight(it.weight)) })
