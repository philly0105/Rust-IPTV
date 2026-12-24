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
import androidx.compose.ui.graphics.Brush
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
import com.philly.tsrustiptv.tv.ui.widgets.focusFrame
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

/** Theme cards in a line of the picker. */
const val THEME_CARDS_PER_LINE = 3

/** The width of a theme card: three to a line across the options pane (610 dp with the gaps). */
val ThemeCardW: Dp = 190.dp

/** The gap between theme cards. */
val ThemeCardGap: Dp = 20.dp

private val PreviewH: Dp = 107.dp
private val SwatchW: Dp = 72.dp

/** The colours of the accents that have one, once round. */
private val EVERY_COLOR: List<Color> = Tsr.accents.filter { it.seed != null }.map { it.color }.let { it + it.first() }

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
 * line. The theme in use carries a check mark; focus grows the card and rings the preview.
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
        Box(Modifier.size(ThemeCardW, PreviewH).focusFrame(focused)) {
            ThemePreview(palette, Modifier.size(ThemeCardW, PreviewH).clip(shape))
            // The theme in use has the check mark; every preview a hairline, so one as dark as the
            // page (OLED on OLED) doesn't melt into it.
            Box(Modifier.size(ThemeCardW, PreviewH).border(1.dp, colors.edge, shape))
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
 * A miniature of the app in a palette: a picture that melts into the page, the bar's dark pill, a
 * title over its two buttons, and a row of cards.
 */
@Composable
private fun ThemePreview(p: TsrColors, modifier: Modifier) {
    Box(modifier.background(p.bg)) {
        Box(Modifier.fillMaxWidth().height(70.dp).background(Brush.verticalGradient(listOf(p.light, p.bg))))
        Row(
            Modifier.align(Alignment.TopCenter).padding(top = 7.dp).clip(CircleShape).background(p.deep).padding(horizontal = 4.dp, vertical = 3.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp), verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.size(20.dp, 7.dp).clip(CircleShape).background(p.accent))
            repeat(3) { Box(Modifier.size(13.dp, 3.dp).clip(CircleShape).background(p.fgMuted)) }
        }
        Column(Modifier.padding(start = 11.dp, top = 33.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            Box(Modifier.size(74.dp, 8.dp).clip(RoundedCornerShape(2.dp)).background(p.fg))
            Row(horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                Box(Modifier.size(27.dp, 9.dp).clip(CircleShape).background(p.solid))
                Box(Modifier.size(22.dp, 9.dp).clip(CircleShape).background(p.deep))
            }
        }
        Row(Modifier.align(Alignment.BottomStart).padding(start = 11.dp, bottom = 9.dp), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            repeat(4) { Box(Modifier.size(37.dp, 24.dp).clip(RoundedCornerShape(4.dp)).background(p.surface3)) }
        }
    }
}

/**
 * One accent: a disc of its colour with its name under it, or with `color` null one of every
 * colour, for the room that takes its colour from the picture. The accent in use carries a check
 * mark in the disc; focus grows the swatch and rings the disc.
 */
@Composable
fun AccentSwatch(
    choice: SettingsChoice,
    color: Color?,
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
        val fill = if (color != null) Modifier.background(color) else Modifier.background(Brush.sweepGradient(EVERY_COLOR))
        // The hairline keeps a disc visible on a page of a close colour.
        Box(
            Modifier.padding(6.dp).size(36.dp).focusFrame(focused, CircleShape).clip(CircleShape).then(fill).border(1.dp, colors.edge, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            if (current) Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(20.dp), tint = Color.White)
        }
        Spacer(Modifier.height(4.dp))
        Text(
            choice.label, style = Tsr.type.caption, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
            fontWeight = if (current || focused) FontWeight.SemiBold else FontWeight.Normal,
            color = if (current || focused) colors.fg else colors.fgMuted,
        )
    }
}
