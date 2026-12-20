// The look (docs/design.md, Look): the themes (each a full palette), the seven accents, the type
// scale and the layout constants, all in dp/sp for the 960x540 dp screen.
//
//     Text(title, style = Tsr.type.title, color = Tsr.colors.fg)
//     Text(label, color = Tsr.colors.accentText)       // the accent as text or an icon on bg
//     Box(Modifier.background(Tsr.colors.accent))       // the accent as a fill or a ring
//     Modifier.padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop)
package com.philly.tsrustiptv.tv.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.lerp
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme
import androidx.tv.material3.lightColorScheme
import com.philly.tsrustiptv.tv.App

/**
 * The colour tokens of a theme, with the chosen accent in `accent`, `accentFg` and `accentText`.
 *
 * - `accent`: fills (a focused button, a selected tab), focus rings, progress bars.
 * - `accentFg`: text and icons drawn on an `accent` fill.
 * - `accentText`: the accent as text or an icon on `bg` or a surface (a selected item's label, a
 *   kicker). The same as `accent` on dark themes, darker on light ones so it stays readable.
 * - `onImage`, `onImageMuted`: text drawn over artwork or video behind a dark gradient, the same in
 *   every theme.
 */
data class TsrColors(
    val bg: Color = Color(0xFF0C1320),
    val surface: Color = Color(0xFF121A29),
    val surface2: Color = Color(0xFF182131),
    val surface3: Color = Color(0xFF202A3C),
    val selected: Color = Color(0xFF233047),
    val edge: Color = Color(0xFF252F40),
    val fg: Color = Color(0xFFE3E7EE),
    val fgMuted: Color = Color(0xFFA9B3C5),
    val fgSubtle: Color = Color(0xFF8F9AB0),
    val accent: Color = Color(0xFFF5B544),
    val accentFg: Color = Color(0xFF1B1204),
    val accentText: Color = Color(0xFFF5B544),
    val danger: Color = Color(0xFFFF7A7A),
    val success: Color = Color(0xFF4FD49B),
    val live: Color = Color(0xFFD92D3A),
    val scrim: Color = Color(0xB8040810),
    /** The light plate behind channel logos (many are dark on transparent). */
    val plate: Color = Color(0xFFEEF1F5),
    val onImage: Color = Color(0xFFF4F6FA),
    val onImageMuted: Color = Color(0xFFC5CCD8),
    /** True for a light theme (Daylight). */
    val isLight: Boolean = false,
)

/** One accent choice of Settings. `name` is a proper name, shown as it is. */
data class Accent(val id: String, val name: String, val color: Color, val fg: Color)

/**
 * One theme of Settings: a palette without its accent. `name` is a proper name, shown as it is
 * (what each theme is for is Settings text, `settings_theme_blurb_<id>`).
 */
data class Theme(val id: String, val name: String, val palette: TsrColors)

/** The type scale in sp: caption 13, body 15, title 18, headline 24, display 32. */
class TsrType {
    val caption = TextStyle(fontSize = 13.sp, lineHeight = 17.sp)
    val body = TextStyle(fontSize = 15.sp, lineHeight = 20.sp)
    val title = TextStyle(fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.Medium)
    val headline = TextStyle(fontSize = 24.sp, lineHeight = 30.sp, fontWeight = FontWeight.SemiBold)
    val display = TextStyle(fontSize = 32.sp, lineHeight = 38.sp, fontWeight = FontWeight.SemiBold)
}

/**
 * Layout constants in dp. Top-level screens sit under the tab bar: they draw from `contentX` to
 * `contentRight` and from `contentTop` down to `contentBottom`, above the key hint footer at
 * `hintsY`. Pushed screens (details, Library, Sources, editors) and Welcome have no tab bar and
 * start at `safeX`, `safeY`.
 */
class TsrLayout {
    val screenW: Dp = 960.dp
    val screenH: Dp = 540.dp
    val safeX: Dp = 48.dp
    val safeY: Dp = 27.dp

    /** The tab bar: its top and height. */
    val tabsY: Dp = 18.dp
    val tabsH: Dp = 40.dp

    /** Where a top-level screen's content starts and ends. */
    val contentX: Dp = 48.dp
    val contentTop: Dp = 72.dp
    val contentRight: Dp = 912.dp
    val contentBottom: Dp = 494.dp
    val hintsY: Dp = 504.dp
    val gap: Dp = 12.dp
    val radius: Dp = 8.dp
    val posterW: Dp = 110.dp
    val posterH: Dp = 165.dp
    val rowH: Dp = 48.dp
    val logoW: Dp = 64.dp
    val logoH: Dp = 36.dp

    /** Focus animation, in milliseconds (120 to 160). */
    val focusMs: Int = 140

    /** How much a focused card (poster, tile) grows. */
    val focusScale: Float = 1.06f
}

/**
 * What a screen may set beyond colours: corner radii, focus timing and growth, the halo, a band
 * inside the focus ring and a display face. The defaults are today's values, so a screen that sets
 * nothing draws exactly as before. A Streaming service page sets them from its look (LookScope).
 */
data class TsrLook(
    /** Cards, and the default focus shape (`TsrShape` given to focusRing, FocusBox, focusLift). */
    val radius: Dp = 8.dp,
    /** ActionButton. */
    val buttonRadius: Dp = 8.dp,
    val focusMs: Int = 140,
    val focusScale: Float = 1.06f,
    val halo: Boolean = true,
    /** Halo colour; null keeps the theme rule (accent on dark, fg as a shadow on light). */
    val haloColor: Color? = null,
    /** A 2 dp band drawn just inside the 3 dp focus ring; null for none. */
    val ringBand: Color? = null,
    /** The face of titles and headings; null keeps the system face. */
    val display: FontFamily? = null,
) {
    /** The default focus shape at `radius`. */
    val shape: Shape = RoundedCornerShape(radius)
    val buttonShape: Shape = RoundedCornerShape(buttonRadius)
}

/** `style` in the look's display face; `style` itself under the default look. */
fun TsrLook.heading(style: TextStyle): TextStyle = if (display == null) style else style.copy(fontFamily = display)

// Internal, not private: the nodes of the focus modifiers read them where they sit
// (`currentValueOf`). Composables read `Tsr.colors` and `Tsr.look`.
internal val LocalTsrColors = staticCompositionLocalOf { TsrColors() }
internal val LocalTsrLook = staticCompositionLocalOf { TsrLook() }

object Tsr {
    /** The colours of the current theme with the current accent applied. */
    val colors: TsrColors
        @Composable @ReadOnlyComposable get() = LocalTsrColors.current

    /** Radii, focus motion and display face of the subtree: today's values outside a service look. */
    val look: TsrLook
        @Composable @ReadOnlyComposable get() = LocalTsrLook.current

    val type = TsrType()
    val layout = TsrLayout()

    /** The accent choices in Settings order. */
    val accents = listOf(
        Accent("amber", "Amber", Color(0xFFF5B544), Color(0xFF1B1204)),
        Accent("teal", "Teal", Color(0xFF3CCFBD), Color(0xFF03201C)),
        Accent("violet", "Violet", Color(0xFFB7A0FF), Color(0xFF170C33)),
        Accent("rose", "Rose", Color(0xFFFF8FB3), Color(0xFF2E0614)),
        Accent("lime", "Lime", Color(0xFFB4E05A), Color(0xFF141F02)),
        Accent("sky", "Sky", Color(0xFF6CC2FF), Color(0xFF03182B)),
        Accent("coral", "Coral", Color(0xFFFF9474), Color(0xFF2B0D04)),
    )

    /** One accent by id; amber for an unknown id. */
    fun accent(id: String): Accent = accents.firstOrNull { it.id == id } ?: accents[0]

    /** The theme choices in Settings order. Midnight is the original look. */
    val themes = listOf(
        Theme("midnight", "Midnight", TsrColors()),
        Theme(
            "oled", "OLED Black",
            TsrColors(
                bg = Color(0xFF000000), surface = Color(0xFF0B0B0D), surface2 = Color(0xFF141417),
                surface3 = Color(0xFF1D1D21), selected = Color(0xFF26262C), edge = Color(0xFF2A2A30),
                fg = Color(0xFFEDEDF0), fgMuted = Color(0xFFABABB5), fgSubtle = Color(0xFF8A8A94),
                scrim = Color(0xCC000000),
            ),
        ),
        Theme(
            "graphite", "Graphite",
            TsrColors(
                bg = Color(0xFF16171A), surface = Color(0xFF1E1F23), surface2 = Color(0xFF26282D),
                surface3 = Color(0xFF30323A), selected = Color(0xFF3A3D45), edge = Color(0xFF363940),
                fg = Color(0xFFE7E8EB), fgMuted = Color(0xFFAEB1B9), fgSubtle = Color(0xFF8F939C),
                scrim = Color(0xC00A0B0D),
            ),
        ),
        Theme(
            "cinema", "Cinema",
            TsrColors(
                bg = Color(0xFF140E0C), surface = Color(0xFF1D1513), surface2 = Color(0xFF271D1A),
                surface3 = Color(0xFF322622), selected = Color(0xFF412F29), edge = Color(0xFF3B2C27),
                fg = Color(0xFFF1E9E4), fgMuted = Color(0xFFC6B5AB), fgSubtle = Color(0xFFA08E84),
                scrim = Color(0xC0100806),
            ),
        ),
        Theme(
            "nord", "Nord",
            TsrColors(
                bg = Color(0xFF2B303B), surface = Color(0xFF333946), surface2 = Color(0xFF3B4251),
                surface3 = Color(0xFF444C5D), selected = Color(0xFF4E576A), edge = Color(0xFF4A5264),
                fg = Color(0xFFECEFF4), fgMuted = Color(0xFFCAD1DD), fgSubtle = Color(0xFFAAB3C3),
                scrim = Color(0xC01A1E26),
            ),
        ),
        Theme(
            "evergreen", "Evergreen",
            TsrColors(
                bg = Color(0xFF0C1512), surface = Color(0xFF121F1A), surface2 = Color(0xFF192922),
                surface3 = Color(0xFF20342B), selected = Color(0xFF294236), edge = Color(0xFF2A3D34),
                fg = Color(0xFFE2EDE8), fgMuted = Color(0xFFA8BFB4), fgSubtle = Color(0xFF89A297),
                scrim = Color(0xC0060C0A),
            ),
        ),
        Theme(
            "daylight", "Daylight",
            TsrColors(
                bg = Color(0xFFF2F4F7), surface = Color(0xFFFFFFFF), surface2 = Color(0xFFE8ECF1),
                surface3 = Color(0xFFDCE2EA), selected = Color(0xFFD3DCE8), edge = Color(0xFFC6CFDB),
                fg = Color(0xFF131925), fgMuted = Color(0xFF465163), fgSubtle = Color(0xFF5F6A7C),
                danger = Color(0xFFC62828), success = Color(0xFF1B7F52), live = Color(0xFFD32F2F),
                scrim = Color(0x99101622), plate = Color(0xFFE2E7EE), isLight = true,
            ),
        ),
    )

    /** One theme by id; Midnight for an unknown id. */
    fun theme(id: String): Theme = themes.firstOrNull { it.id == id } ?: themes[0]

    /**
     * A theme's palette with an accent applied. On a light theme `accentText` is the accent
     * darkened until it reads on the pale background.
     */
    fun palette(themeId: String, accentId: String): TsrColors {
        val t = theme(themeId).palette
        val a = accent(accentId)
        val text = if (t.isLight) lerp(a.color, Color.Black, 0.52f) else a.color
        return t.copy(accent = a.color, accentFg = a.fg, accentText = text)
    }
}

/**
 * Provides the colours (following the `theme` and `accent` settings as they change) and a matching
 * tv-material theme, so tv-material components used by an area pick up the same palette.
 */
@Composable
fun TsrTheme(content: @Composable () -> Unit) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    val colors = remember(change) { Tsr.palette(store.str("theme"), store.str("accent")) }
    TsrScope(colors, content = content)
}

/**
 * The player's colours: video is dark whatever the theme, so the player and its overlays always use
 * Midnight's palette with the chosen accent. The shell wraps the player layer in it.
 */
@Composable
fun PlayerTheme(content: @Composable () -> Unit) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    val colors = remember(change) { Tsr.palette("midnight", store.str("accent")) }
    // The default look, so the player keeps today's focus and shapes even over a service page.
    TsrScope(colors, content = content)
}

/**
 * Colours and look for a subtree, with the matching tv-material scheme. TsrTheme and PlayerTheme
 * call it; a Streaming service page gets it through LookScope.
 */
@Composable
fun TsrScope(colors: TsrColors, look: TsrLook = TsrLook(), content: @Composable () -> Unit) {
    val scheme = if (colors.isLight) {
        lightColorScheme(
            primary = colors.accent, onPrimary = colors.accentFg, background = colors.bg, onBackground = colors.fg,
            surface = colors.surface, onSurface = colors.fg, surfaceVariant = colors.surface2,
            onSurfaceVariant = colors.fgMuted, error = colors.danger, border = colors.edge,
        )
    } else {
        darkColorScheme(
            primary = colors.accent, onPrimary = colors.accentFg, background = colors.bg, onBackground = colors.fg,
            surface = colors.surface, onSurface = colors.fg, surfaceVariant = colors.surface2,
            onSurfaceVariant = colors.fgMuted, error = colors.danger, border = colors.edge,
        )
    }
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(LocalTsrColors provides colors, LocalTsrLook provides look, content = content)
    }
}
