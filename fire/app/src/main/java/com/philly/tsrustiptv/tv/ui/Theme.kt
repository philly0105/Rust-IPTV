// The look (docs/design.md, Look): the Roku channel's colours, the seven accents, the type scale
// and the layout constants, all in dp/sp for the 960x540 dp screen.
//
//     Text(title, style = Tsr.type.title, color = Tsr.colors.fg)
//     Modifier.padding(start = Tsr.layout.contentX)
package com.philly.tsrustiptv.tv.ui

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.MaterialTheme
import androidx.tv.material3.darkColorScheme
import com.philly.tsrustiptv.tv.App

/** The colour tokens, with the chosen accent in `accent` and `accentFg`. */
data class TsrColors(
    val bg: Color = Color(0xFF0B111B),
    val surface: Color = Color(0xFF111D2D),
    val surface2: Color = Color(0xFF172537),
    val surface3: Color = Color(0xFF20364D),
    val selected: Color = Color(0xFF263B51),
    val edge: Color = Color(0xFF345066),
    val fg: Color = Color(0xFFF4F7FB),
    val fgMuted: Color = Color(0xFFC0CDD9),
    val fgSubtle: Color = Color(0xFFA2B4C4),
    val accent: Color = Color(0xFFF5B544),
    val accentFg: Color = Color(0xFF1B1204),
    val danger: Color = Color(0xFFFF7A7A),
    val success: Color = Color(0xFF4FD49B),
    val live: Color = Color(0xFFD92D3A),
    val scrim: Color = Color(0xB8040810),
    /** The light plate behind channel logos (many are dark on transparent). */
    val plate: Color = Color(0xFFEEF1F5),
)

/** One accent choice of Settings. `name` is a proper name, shown as it is. */
data class Accent(val id: String, val name: String, val color: Color, val fg: Color)

/** The type scale in sp: caption 12, body 14, title 17, headline 22, display 36. */
class TsrType {
    val caption = TextStyle(fontSize = 12.sp, lineHeight = 16.sp)
    val body = TextStyle(fontSize = 14.sp, lineHeight = 19.sp)
    val title = TextStyle(fontSize = 17.sp, lineHeight = 22.sp, fontWeight = FontWeight.Medium)
    val headline = TextStyle(fontSize = 22.sp, lineHeight = 28.sp, fontWeight = FontWeight.SemiBold)
    val display = TextStyle(fontSize = 36.sp, lineHeight = 42.sp, fontWeight = FontWeight.SemiBold)
}

/**
 * Layout constants in dp. Top-level screens draw from `contentX` (right of the collapsed rail) to
 * `contentRight`; pushed screens and Welcome start at `safeX`. Content ends above `hintsY`, where
 * the key hint footer sits.
 */
class TsrLayout {
    val screenW: Dp = 960.dp
    val screenH: Dp = 540.dp
    val safeX: Dp = 48.dp
    val safeY: Dp = 27.dp
    val railCollapsed: Dp = 88.dp
    val railExpanded: Dp = 200.dp
    val contentX: Dp = 104.dp
    val contentRight: Dp = 912.dp
    val hintsY: Dp = 500.dp
    val gap: Dp = 12.dp
    val radius: Dp = 6.dp
    val posterW: Dp = 110.dp
    val posterH: Dp = 165.dp
    val rowH: Dp = 48.dp
    val logoW: Dp = 64.dp
    val logoH: Dp = 36.dp

    /** Focus animation, in milliseconds (120 to 160). */
    val focusMs: Int = 140
}

private val LocalTsrColors = staticCompositionLocalOf { TsrColors() }

object Tsr {
    /** The colours with the current accent applied. */
    val colors: TsrColors
        @Composable @ReadOnlyComposable get() = LocalTsrColors.current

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
}

/**
 * Provides the colours (following the `accent` setting as it changes) and a matching tv-material
 * theme, so tv-material components used by an area pick up the same palette.
 */
@Composable
fun TsrTheme(content: @Composable () -> Unit) {
    val store = App.get().store
    val change by store.changes.collectAsState()
    val colors = remember(change) {
        val a = Tsr.accent(store.str("accent"))
        TsrColors(accent = a.color, accentFg = a.fg)
    }
    val scheme = darkColorScheme(
        primary = colors.accent,
        onPrimary = colors.accentFg,
        background = colors.bg,
        onBackground = colors.fg,
        surface = colors.surface,
        onSurface = colors.fg,
        surfaceVariant = colors.surface2,
        onSurfaceVariant = colors.fgMuted,
        error = colors.danger,
        border = colors.edge,
    )
    MaterialTheme(colorScheme = scheme) {
        CompositionLocalProvider(LocalTsrColors provides colors, content = content)
    }
}
