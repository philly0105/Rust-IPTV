// The look (docs/design.md, Look): the room (the palette a theme works out from one colour), the
// accents, the app's typeface and type scale and the layout constants, all in dp/sp for the
// 960x540 dp screen.
//
//     Text(title, style = Tsr.type.title, color = Tsr.colors.fg)
//     Text(name, style = Tsr.type.bill(name), color = Tsr.colors.fg)   // a title over a picture
//     Box(Modifier.background(Tsr.colors.accent))       // "this is on": pale, with accentFg on it
//     Modifier.padding(start = Tsr.layout.contentX, top = Tsr.layout.contentTop)
package com.philly.tsrustiptv.tv.ui

import android.content.Context
import androidx.compose.animation.VectorConverter
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.tween
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.State
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Shadow
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.em
import androidx.compose.ui.unit.sp
import androidx.core.content.res.ResourcesCompat
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme
import com.philly.tsrustiptv.core.Room
import com.philly.tsrustiptv.core.RoomSeed
import com.philly.tsrustiptv.core.RoomTheme
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R

/**
 * The colour tokens of the page. In the app they are a room's (core/Room.kt): white text on one
 * colour, which the picture on the page lends. A Streaming service page brings its own
 * (LookScope), and what it does not name falls back to the fields it does.
 *
 * - `accent`, `accentFg`: "this is on" and the focused row of a list: a pale fill with dark text.
 *   Progress bars too.
 * - `accentText`: the accent as text or an icon on `bg` or a surface.
 * - `solid`, `solidFg`: "do it", the one main button of a view: white with near-black text.
 * - `deep`: "you can", the dark pills, the tab bar and what a control opens; `lift` is the same a
 *   step up, for a dark pill with focus and raised panels.
 * - `focus`, `focusGap`: the focus ring and the dark line that keeps it off the picture.
 * - `light`: the room's own tone where it is drawn as a mark; `liveDot` the red dot beside "Live".
 * - `onImage`, `onImageMuted`: text drawn over artwork or video behind a dark gradient.
 */
data class TsrColors(
    val bg: Color,
    val surface: Color,
    val surface2: Color,
    val surface3: Color,
    val selected: Color,
    val edge: Color = Color.White.copy(alpha = 0.14f),
    val fg: Color = Color.White,
    val fgMuted: Color,
    val fgSubtle: Color,
    val accent: Color,
    val accentFg: Color,
    val accentText: Color = accent,
    val danger: Color = Color(0xFFFFC0B8),
    val success: Color = Color(0xFFA5EBBE),
    val warning: Color = Color(0xFFFFD88A),
    val live: Color = Color(0xFFC8281C),
    val scrim: Color = Color(0x99000000),
    /** The light plate behind channel logos (many are dark on transparent). */
    val plate: Color = Color(0xFFF2F3F1),
    val onImage: Color = Color.White,
    val onImageMuted: Color = Color(0xFFD6D9D7),
    val solid: Color = accent,
    val solidFg: Color = accentFg,
    val deep: Color = surface2,
    val lift: Color = surface3,
    val light: Color = accent,
    val liveDot: Color = live,
    /** The unfilled part of a progress bar. */
    val track: Color = surface3,
    val focus: Color = accent,
    val focusGap: Color = Color.Transparent,
)

/**
 * One accent choice of Settings: a room of one hue, or with `seed` null the room that follows the
 * picture. `name` is a proper name, shown as it is; `color` is what its swatch shows.
 */
data class Accent(val id: String, val name: String, val seed: RoomSeed?, val color: Color)

/**
 * One theme of Settings: the same room with the lamps down or up, or true black. `name` is shown
 * as it is (what each theme is for is Settings text, `settings_theme_blurb_<id>`).
 */
data class Theme(val id: String, val name: String, val room: RoomTheme)

/** Geist, the app's typeface (docs/design.md, Look). A script it lacks is drawn in the system's. */
val Geist = FontFamily(
    Font(R.font.geist_400, FontWeight.Normal),
    Font(R.font.geist_500, FontWeight.Medium),
    Font(R.font.geist_600, FontWeight.SemiBold),
    Font(R.font.geist_700, FontWeight.Bold),
)

/**
 * Loads Geist's files with the call Compose makes for a bundled font, so they are in that call's
 * cache when the first screen lays out its text. Off the main thread.
 */
fun warmFaces(context: Context) {
    for (file in listOf(R.font.geist_400, R.font.geist_500, R.font.geist_600, R.font.geist_700)) ResourcesCompat.getFont(context, file)
}

/** The type scale in sp: caption 13, body 15, title 18, headline 24, display 32, and a bill. */
class TsrType {
    val caption = TextStyle(fontFamily = Geist, fontSize = 13.sp, lineHeight = 17.sp)
    val body = TextStyle(fontFamily = Geist, fontSize = 15.sp, lineHeight = 20.sp, letterSpacing = (-0.006).em)
    val title = TextStyle(fontFamily = Geist, fontSize = 18.sp, lineHeight = 23.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.015).em)
    val headline = TextStyle(fontFamily = Geist, fontSize = 24.sp, lineHeight = 29.sp, fontWeight = FontWeight.SemiBold, letterSpacing = (-0.024).em)
    val display = TextStyle(fontFamily = Geist, fontSize = 32.sp, lineHeight = 36.sp, fontWeight = FontWeight.Bold, letterSpacing = (-0.034).em)

    /**
     * A title over a picture, billed like a film: as large as the place allows, smaller the longer
     * it is, so nearly every title fits two lines. `scale` is against Home's.
     */
    fun bill(text: String, scale: Float = 1f): TextStyle {
        val size = BILL_SP * scale * billScale(text)
        return display.copy(fontSize = size.sp, lineHeight = (size * 1.04f).sp, letterSpacing = (-0.04).em)
    }

    companion object {
        private const val BILL_SP = 50f

        /** How much smaller a longer title is set (a wide letter counts twice). */
        internal fun billScale(text: String): Float {
            val length = text.sumOf { c -> if (c.code in 0x1100..0x115F || c.code in 0x2E80..0xD7FF || c.code in 0xF900..0xFAFF || c.code in 0xFF00..0xFF60) 2L else 1L }
            return when {
                length < 15 -> 1f
                length < 28 -> 0.86f
                length < 44 -> 0.7f
                else -> 0.56f
            }
        }
    }
}

/**
 * Layout constants in dp. Top-level screens sit under the tab bar: they draw from `contentX` to
 * `contentRight` and from `contentTop` down to `contentBottom`, above the key hint footer at
 * `hintsY`; the picture at the top of a page runs up behind the bar. Pushed screens (details,
 * Sources, editors) and Welcome have no tab bar and start at `safeX`, `safeY`.
 */
class TsrLayout {
    val screenW: Dp = 960.dp
    val screenH: Dp = 540.dp
    val safeX: Dp = 48.dp
    val safeY: Dp = 27.dp

    /** The tab bar: its top and height. */
    val tabsY: Dp = 18.dp
    val tabsH: Dp = 42.dp

    /** Where a top-level screen's content starts and ends. */
    val contentX: Dp = 48.dp
    val contentTop: Dp = 72.dp
    val contentRight: Dp = 912.dp
    val contentBottom: Dp = 494.dp
    val hintsY: Dp = 504.dp
    val gap: Dp = 12.dp

    /** The corners of a card, of a panel (what a control opens, a group of rows) and of a small box. */
    val radius: Dp = 10.dp
    val sheet: Dp = 20.dp
    val radiusSmall: Dp = 6.dp
    val posterW: Dp = 110.dp
    val posterH: Dp = 165.dp
    val rowH: Dp = 48.dp
    val logoW: Dp = 64.dp
    val logoH: Dp = 36.dp

    /** Focus animation, in milliseconds (120 to 160). */
    val focusMs: Int = 140

    /** How much a focused card (poster, tile) grows. */
    val focusScale: Float = 1.05f

    /** The page changing its colour, and a picture dissolving into the next, in milliseconds. */
    val washMs: Int = 650
}

/**
 * What a subtree may set beyond colours: corner radii, focus timing and growth, how focus is
 * drawn, and a display face. The defaults are the app's: pills, and a ring that stands off what
 * has focus. A Streaming service page sets its own from its look (LookScope).
 */
data class TsrLook(
    /** Cards, and the default focus shape (`TsrShape` given to focusRing, FocusBox, focusLift). */
    val radius: Dp = 10.dp,
    /** ActionButton. */
    val buttonRadius: Dp = 999.dp,
    val focusMs: Int = 140,
    val focusScale: Float = 1.05f,
    /**
     * The gap between an element and the ring around it, filled with `focusGap`; null draws the
     * ring inside the element's own edge, as a service page does.
     */
    val ringGap: Dp? = 2.5.dp,
    /** Buttons are the app's: white for the main one, dark for the others, a ring on focus. False fills the focused one with the accent. */
    val pills: Boolean = true,
    /** A soft glow around a lifted card, in `haloColor` or the accent. */
    val halo: Boolean = false,
    val haloColor: Color? = null,
    /** A 2 dp band drawn just inside a 3 dp ring that is drawn inside; null for none. */
    val ringBand: Color? = null,
    /** The face of titles and headings; null keeps the app's. */
    val display: FontFamily? = null,
) {
    /** The default focus shape at `radius`. */
    val shape: Shape = RoundedCornerShape(radius)
    val buttonShape: Shape = RoundedCornerShape(buttonRadius)
}

/** With a soft dark shadow: small text over a picture where no shade lies under it. */
fun TextStyle.overPicture(): TextStyle = copy(shadow = Shadow(Color.Black.copy(alpha = 0.7f), blurRadius = 10f))

/** `style` in the look's display face; `style` itself under the default look. */
fun TsrLook.heading(style: TextStyle): TextStyle = if (display == null) style else style.copy(fontFamily = display)

// Internal, not private: the nodes of the focus modifiers read them where they sit
// (`currentValueOf`). Composables read `Tsr.colors` and `Tsr.look`.
internal val LocalTsrColors = staticCompositionLocalOf { Tsr.palette("dark", Room.DEFAULT) }
internal val LocalTsrLook = staticCompositionLocalOf { TsrLook() }
internal val LocalTsrWash = staticCompositionLocalOf<State<Color>> { mutableStateOf(Color.Black) }

object Tsr {
    /** The colours of the page: the room's, or a service's. */
    val colors: TsrColors
        @Composable @ReadOnlyComposable get() = LocalTsrColors.current

    /** Radii, focus drawing and display face of the subtree: the app's outside a service look. */
    val look: TsrLook
        @Composable @ReadOnlyComposable get() = LocalTsrLook.current

    /**
     * The page's colour on its way from one room to the next. `colors.bg` is where it is going, at
     * once; this is what is on screen. Read it while drawing only (ui/Room.kt, `roomFill`, `melt`):
     * read in a composition it would compose on every frame of the change.
     */
    val wash: State<Color>
        @Composable @ReadOnlyComposable get() = LocalTsrWash.current

    val type = TsrType()
    val layout = TsrLayout()

    /** The accent choices in Settings order. The first follows the picture; the others fix the room's hue. */
    val accents: List<Accent> = listOf(accentOf(Room.FOLLOW, "Picture", null)) +
        Room.accents.map { (id, seed) -> accentOf(id, id.replaceFirstChar(Char::uppercase), seed) }

    private fun accentOf(id: String, name: String, seed: RoomSeed?): Accent =
        Accent(id, name, seed, Color(Room.colors(seed ?: Room.DEFAULT, RoomTheme.DARK).light))

    /** One accent by id; the one that follows the picture for an unknown id. */
    fun accent(id: String): Accent = accents.firstOrNull { it.id == id } ?: accents[0]

    /** The theme choices in Settings order. */
    val themes = listOf(
        Theme("dark", "Dark", RoomTheme.DARK),
        Theme("light", "Light", RoomTheme.LIGHT),
        Theme("oled", "OLED Black", RoomTheme.OLED),
    )

    /** The theme of a `theme` setting; one saved by an earlier version is read as the nearest. */
    fun theme(id: String): Theme = RoomTheme.of(id).let { room -> themes.first { it.room == room } }

    /** The room of `seed` in a theme, as the page's colours. */
    fun palette(themeId: String, seed: RoomSeed): TsrColors {
        val theme = RoomTheme.of(themeId)
        val room = Room.colors(seed, theme)
        val light = theme == RoomTheme.LIGHT
        return TsrColors(
            bg = Color(room.bg), surface = Color(room.surface), surface2 = Color(room.surface2), surface3 = Color(room.surface3),
            selected = Color(room.selected), fgMuted = Color(room.fgMuted), fgSubtle = Color(room.fgSubtle),
            accent = Color(room.pale), accentFg = Color(room.ink),
            danger = if (light) Color(0xFFFFCCC5) else Color(0xFFFFC0B8),
            scrim = if (theme == RoomTheme.OLED) Color(0xC7000000) else Color(0x99000000),
            solid = Color.White, solidFg = Color(0xFF0C0D0B),
            deep = Color(room.deep), lift = Color(room.lift), light = Color(room.light), liveDot = Color(0xFFFF4B3E),
            track = Color.White.copy(alpha = 0.22f), focus = Color.White, focusGap = Color.Black.copy(alpha = 0.45f),
        )
    }
}

/**
 * Provides the room's colours, following the `theme` and `accent` settings and the picture on the
 * page (RoomLight), and a matching tv-material theme. A new room is there at once for everything
 * that is drawn in it, and the page itself washes over to it (`Tsr.wash`).
 */
@Composable
fun TsrTheme(content: @Composable () -> Unit) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    val theme = remember(change) { store.str("theme") }
    val accent = remember(change) { Tsr.accent(store.str("accent")) }
    val seed = accent.seed ?: RoomLight.seed
    val colors = remember(theme, seed) { Tsr.palette(theme, seed) }
    val wash = remember { Animatable(colors.bg, Color.VectorConverter(colors.bg.colorSpace)) }
    LaunchedEffect(colors.bg) {
        // The frame that draws the new room comes first: composing it must not eat into the wash.
        withFrameNanos { }
        wash.animateTo(colors.bg, tween(Tsr.layout.washMs))
    }
    val shown = remember { wash.asState() }
    TsrScope(colors, wash = shown, content = content)
}

/**
 * The player's colours: video is dark whatever the theme, so the player and its overlays always
 * use the dark room, in the colour of the page or of the accent. The shell wraps the player layer
 * in it.
 */
@Composable
fun PlayerTheme(content: @Composable () -> Unit) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    val accent = remember(change) { Tsr.accent(store.str("accent")) }
    val seed = accent.seed ?: RoomLight.seed
    val colors = remember(seed) { Tsr.palette("dark", seed) }
    // The default look, so the player keeps the app's focus and shapes even over a service page.
    TsrScope(colors, content = content)
}

/**
 * Colours and look for a subtree, with the matching tv-material scheme. TsrTheme and PlayerTheme
 * call it; a Streaming service page gets it through LookScope. `wash` is the page's colour while
 * it changes; without one it is `colors.bg`, there at once.
 */
@Composable
fun TsrScope(colors: TsrColors, look: TsrLook = TsrLook(), wash: State<Color>? = null, content: @Composable () -> Unit) {
    val scheme = darkColorScheme(
        primary = colors.accent, onPrimary = colors.accentFg, background = colors.bg, onBackground = colors.fg,
        surface = colors.surface, onSurface = colors.fg, surfaceVariant = colors.surface2,
        onSurfaceVariant = colors.fgMuted, error = colors.danger, border = colors.edge,
    )
    val still = remember(colors.bg) { mutableStateOf(colors.bg) }
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(
            LocalTsrColors provides colors, LocalTsrLook provides look, LocalTsrWash provides (wash ?: still), content = content,
        )
    }
}
