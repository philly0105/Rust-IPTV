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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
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
 * app's, and at Off the colours do too. `pageFg` is the text colour of the page the wordmark sits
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

    /** Null at Colours and Off: the system face. */
    val face: FontFamily? = if (full) spec.type.face?.family() else null
    val numerals: FontFamily? = if (full) (spec.type.numerals ?: spec.type.face)?.family() else null
    val caps: Boolean = full && spec.type.caps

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
        /** The app's corner radius (Tsr.layout.radius), for cards and buttons below Full. */
        const val DEFAULT_RADIUS = 8f
    }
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

/** The look's palette as the app's colour tokens. Every look is dark. */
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
        isLight = false,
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
)

/** At Colours: the look's band and glow over today's radii, growth and timing. */
private fun LookSpec.toColorsLook(): TsrLook = TsrLook(
    haloColor = palette.glow?.let(::Color),
    ringBand = Color(palette.band),
)

/** The bundled face as a Compose family, one Font per static file. */
fun FaceSpec.family(): FontFamily = FontFamily(files.map { Font(it.res, FontWeight(it.weight)) })
