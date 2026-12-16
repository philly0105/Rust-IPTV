// The Appearance section's pickers, drawn in the options list itself rather than in a dialog: the
// theme cards (a small live preview of each palette, its name and what it is for) and the accent
// swatches. Select on one saves it, and the app re-themes at once (TsrTheme follows the settings).
package com.philly.tsrustiptv.tv.ui.settings

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.SettingsChoice
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.TsrColors
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** Theme cards in a line of the picker. */
const val THEME_CARDS_PER_LINE = 4

/** The width of a theme card: four to a line across the options pane (626 dp with the gaps). */
val ThemeCardW: Dp = 146.dp

/** The gap between theme cards. */
val ThemeCardGap: Dp = 14.dp

private val PreviewH: Dp = 82.dp
private val SwatchW: Dp = 72.dp

/** How much a focused card or swatch has grown, animated like the app's other cards. */
@Composable
private fun focusScale(focused: Boolean): Float {
    val scale by animateFloatAsState(if (focused) Tsr.layout.focusScale else 1f, tween(Tsr.layout.focusMs), label = "scale")
    return scale
}

/**
 * A heading over a picker: the setting's name and what it does. Not focusable; the cards or
 * swatches under it are.
 */
@Composable
fun PickerHeader(title: String, desc: String, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Column(modifier.fillMaxWidth()) {
        Text(title, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Text(desc, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 2, overflow = TextOverflow.Ellipsis)
    }
}

/**
 * One theme: a preview drawn in `palette` (the theme with the current accent), its name and its
 * line. The theme in use carries a check mark and a ring of its own; focus grows the card and
 * rings the preview in the accent.
 */
@Composable
fun ThemeCard(
    choice: SettingsChoice,
    palette: TsrColors,
    current: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
    onFocus: (Boolean) -> Unit,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val scale = focusScale(focused)
    val shape = RoundedCornerShape(Tsr.layout.radius)
    Column(
        modifier
            .width(ThemeCardW)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .focusRing(onClick, shape = shape, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
    ) {
        Box(Modifier.size(ThemeCardW, PreviewH)) {
            ThemePreview(palette, Modifier.size(ThemeCardW, PreviewH).clip(shape))
            // The ring: focus in the accent, else the theme in use in the text colour (with the
            // check mark, so it never rests on colour alone), else a hairline that keeps a preview
            // as dark as the page (OLED on OLED) from melting into it.
            val ring = when {
                focused -> Modifier.border(3.dp, colors.accent, shape)
                current -> Modifier.border(2.dp, colors.fg, shape)
                else -> Modifier.border(1.dp, colors.edge, shape)
            }
            Box(Modifier.size(ThemeCardW, PreviewH).then(ring))
            if (current) {
                Box(
                    Modifier.align(Alignment.TopEnd).padding(6.dp).size(20.dp).clip(CircleShape).background(colors.accent),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(14.dp), tint = colors.accentFg)
                }
            }
        }
        Spacer(Modifier.height(7.dp))
        Text(
            choice.label, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = colors.fg,
            maxLines = 1, overflow = TextOverflow.Ellipsis,
        )
        Text(
            choice.desc, style = Tsr.type.caption, color = if (focused) colors.fg else colors.fgMuted,
            maxLines = 2, minLines = 2, overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * A miniature of the app in a palette: the page, a tab bar with the selected tab as an accent
 * pill, a panel with a title and a muted line, and a row of tiles with the first one focused.
 */
@Composable
private fun ThemePreview(p: TsrColors, modifier: Modifier) {
    Box(modifier.background(p.bg)) {
        Row(Modifier.padding(start = 8.dp, top = 7.dp), horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(20.dp, 8.dp).clip(CircleShape).background(p.accent))
            repeat(3) { Box(Modifier.size(14.dp, 4.dp).clip(CircleShape).background(p.fgMuted)) }
        }
        Column(
            Modifier
                .padding(start = 8.dp, top = 22.dp, end = 8.dp)
                .fillMaxWidth()
                .height(30.dp)
                .clip(RoundedCornerShape(4.dp))
                .background(p.surface)
                .padding(horizontal = 7.dp, vertical = 7.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Box(Modifier.size(58.dp, 5.dp).clip(CircleShape).background(p.fg))
            Box(Modifier.size(40.dp, 4.dp).clip(CircleShape).background(p.fgMuted))
        }
        Row(Modifier.align(Alignment.BottomStart).padding(start = 8.dp, bottom = 7.dp), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
            repeat(4) { i ->
                val tile = RoundedCornerShape(3.dp)
                Box(
                    Modifier
                        .size(27.dp, 16.dp)
                        .clip(tile)
                        .background(p.surface2)
                        .then(if (i == 0) Modifier.border(1.5.dp, p.accent, tile) else Modifier),
                )
            }
        }
    }
}

/**
 * One accent: a disc of its colour with its name under it. The accent in use carries a check
 * mark in the disc; focus grows the swatch and rings the disc.
 */
@Composable
fun AccentSwatch(
    choice: SettingsChoice,
    color: Color,
    ink: Color,
    current: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
    onFocus: (Boolean) -> Unit,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val scale = focusScale(focused)
    Column(
        modifier
            .width(SwatchW)
            .graphicsLayer {
                scaleX = scale
                scaleY = scale
            }
            .focusRing(onClick, shape = CircleShape, ring = false, onFocus = {
                focused = it
                onFocus(it)
            }),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Box(
            Modifier.size(46.dp).border(3.dp, if (focused) colors.accent else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            // The hairline keeps a disc visible on a page of a close colour.
            Box(Modifier.size(34.dp).clip(CircleShape).background(color).border(1.dp, colors.edge, CircleShape), contentAlignment = Alignment.Center) {
                if (current) Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(20.dp), tint = ink)
            }
        }
        Spacer(Modifier.height(4.dp))
        Text(
            choice.label, style = Tsr.type.caption, textAlign = TextAlign.Center, maxLines = 1, overflow = TextOverflow.Ellipsis,
            fontWeight = if (current || focused) FontWeight.SemiBold else FontWeight.Normal,
            color = if (current || focused) colors.fg else colors.fgMuted,
        )
    }
}
