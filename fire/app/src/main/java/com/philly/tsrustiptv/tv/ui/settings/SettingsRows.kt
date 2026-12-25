// What the Settings screen is made of (the Roku SetRowItem and SetChoiceDialog): a section of the
// left list, a row of the options list, and the dialog a choice setting opens.
package com.philly.tsrustiptv.tv.ui.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.SettingsChoice
import com.philly.tsrustiptv.core.SettingsModel
import com.philly.tsrustiptv.core.SettingsRow
import com.philly.tsrustiptv.core.SettingsSection
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isMenuKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.Wordmark
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.Looks
import com.philly.tsrustiptv.tv.ui.widgets.DialogScrim
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

/** The corners of a section and of an option. */
private val RowShape = RoundedCornerShape(14.dp)

/** The glyph of an icon name of the settings rows, null for none. */
private fun iconOf(name: String): Int? = when (name) {
    "play" -> R.drawable.ic_play
    "star" -> R.drawable.ic_star
    "lock" -> R.drawable.ic_lock
    "alert" -> R.drawable.ic_alert
    "refresh" -> R.drawable.ic_settings_refresh
    "trash" -> R.drawable.ic_settings_trash
    "info" -> R.drawable.ic_settings_info
    "palette" -> R.drawable.ic_settings_palette
    "filter" -> R.drawable.ic_settings_filter
    "sources" -> R.drawable.ic_sources
    "streaming" -> R.drawable.ic_streaming
    else -> null
}

/**
 * One section of the left list, with its badge (the Sources count) at the right. `current` marks
 * the open section while focus is in its rows.
 */
@Composable
fun SectionItem(section: SettingsSection, current: Boolean, modifier: Modifier, onClick: () -> Unit, onFocus: (Boolean) -> Unit) {
    val colors = Tsr.colors
    FocusBox(onClick = onClick, modifier = modifier.fillMaxWidth().height(40.dp), shape = RowShape, fill = true, selected = current, onFocus = onFocus) { focused ->
        val ink = when {
            focused -> colors.accentFg
            current -> colors.fg
            else -> colors.fgMuted
        }
        Row(Modifier.padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            iconOf(section.icon)?.let {
                Icon(painterResource(it), contentDescription = null, modifier = Modifier.size(18.dp), tint = ink)
                Spacer(Modifier.width(10.dp))
            }
            Text(section.label, Modifier.weight(1f), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (section.badge.isNotEmpty()) {
                Text(
                    section.badge,
                    Modifier
                        .clip(CircleShape)
                        .background(if (focused) Color.Transparent else colors.surface3)
                        .border(1.dp, if (focused) colors.accentFg else Color.Transparent, CircleShape)
                        .padding(horizontal = 8.dp),
                    style = Tsr.type.caption, fontWeight = FontWeight.Medium, color = ink, maxLines = 1,
                )
            }
        }
    }
}

/**
 * One row of the options list (56 dp, taller for a long description): title and description on
 * the left, the value (or a switch, or an arrow for a row that opens a screen) on the right.
 * `working` turns a spinner beside the value (a refresh or the cache clearing).
 */
@Composable
fun OptionRow(
    row: SettingsRow,
    working: Boolean,
    modifier: Modifier,
    onClick: (() -> Unit)?,
    onMenu: (() -> Unit)?,
    onFocus: (Boolean) -> Unit,
) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick, modifier = modifier.fillMaxWidth().heightIn(min = 56.dp), onMenu = onMenu,
        shape = RowShape, fill = true, background = colors.surface, onFocus = onFocus,
    ) { focused ->
        // The row with focus is pale, so everything on it is drawn in ink.
        val ink = if (focused) colors.accentFg else colors.fg
        val quiet = if (focused) colors.accentFg else colors.fgMuted
        Row(
            Modifier
                .fillMaxWidth()
                .heightIn(min = 56.dp)
                .padding(horizontal = 16.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // A service row of Settings > Streaming leads with the service's own tile in miniature.
            if (row.id.startsWith(SettingsModel.SERVICE_ROW)) {
                Looks.get(row.id.substringAfter(':'))?.let {
                    ServiceChip(it, shown = row.on)
                    Spacer(Modifier.width(12.dp))
                }
            }
            iconOf(row.icon)?.let {
                Icon(painterResource(it), contentDescription = null, modifier = Modifier.size(18.dp), tint = if (row.danger && !focused) colors.danger else quiet)
                Spacer(Modifier.width(10.dp))
            }
            Column(Modifier.weight(1f)) {
                Text(
                    row.title, style = Tsr.type.body, fontWeight = FontWeight.SemiBold, color = if (row.danger && !focused) colors.danger else ink,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                if (row.desc.isNotEmpty()) {
                    Text(row.desc, style = Tsr.type.caption, color = quiet, maxLines = 3, overflow = TextOverflow.Ellipsis)
                }
            }
            Spacer(Modifier.width(12.dp))
            if (working) {
                Spinner(size = 16.dp, color = ink)
                Spacer(Modifier.width(8.dp))
            }
            if (row.swatch.isNotEmpty()) {
                Box(Modifier.size(18.dp).clip(CircleShape).background(Tsr.accent(row.swatch).color))
                Spacer(Modifier.width(8.dp))
            }
            // A lock row says what Select does only while it has focus.
            if (row.value.isNotEmpty() && (row.kind != SettingsModel.LOCK || focused)) {
                Text(row.value, Modifier.widthIn(max = 210.dp), style = Tsr.type.body, color = if (row.kind == SettingsModel.CHOICE) ink else quiet, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            if (row.kind == SettingsModel.LINK) {
                Spacer(Modifier.width(6.dp))
                Icon(
                    painterResource(R.drawable.ic_settings_chevron), contentDescription = null, modifier = Modifier.size(20.dp),
                    tint = quiet,
                )
            }
            if (row.kind == SettingsModel.TOGGLE) {
                Spacer(Modifier.width(8.dp))
                // On: filled, the knob at the right in the colour behind it. Off: a quiet track.
                Box(Modifier.size(38.dp, 20.dp).clip(CircleShape).background(if (row.on) ink else if (focused) ink.copy(alpha = 0.22f) else colors.track)) {
                    Box(
                        Modifier
                            .offset(x = if (row.on) 20.dp else 2.dp, y = 2.dp)
                            .size(16.dp)
                            .clip(CircleShape)
                            .background(if (row.on) { if (focused) colors.accent else colors.accentFg } else quiet),
                    )
                }
            }
        }
    }
}

/**
 * A service's wall tile in miniature: its wordmark on its brand colour, so the twelve rows of
 * Settings > Streaming read at a glance. A hidden service's chip fades back with its switch.
 */
@Composable
private fun ServiceChip(look: LookSpec, shown: Boolean) {
    val ink = Color(look.palette.brandInk)
    BoxWithConstraints(
        Modifier
            .size(56.dp, 32.dp)
            .alpha(if (shown) 1f else 0.4f)
            .clip(RoundedCornerShape(6.dp))
            .background(Color(look.palette.brand))
            .padding(horizontal = 7.dp),
        contentAlignment = Alignment.Center,
    ) {
        val spec = look.wordmark
        Wordmark(spec, height = minOf(12.dp, maxWidth * (spec.viewBoxH / spec.viewBoxW)), ink = ink, mark = ink)
    }
}

/**
 * The choices of a setting on a panel at the right, open on the current one (`selectedId`), which
 * carries a tick. Select reports the choice; Back, Left and Menu close without one.
 */
@Composable
fun ChoiceDialog(
    title: String,
    choices: List<SettingsChoice>,
    selectedId: String,
    onChosen: (id: String) -> Unit,
    onClose: () -> Unit,
) {
    val colors = Tsr.colors
    DialogScrim(onBack = onClose, contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier
                .padding(end = Tsr.layout.safeX)
                .width(300.dp)
                .clip(RoundedCornerShape(Tsr.layout.sheet))
                .background(colors.deep)
                .border(1.dp, colors.edge, RoundedCornerShape(Tsr.layout.sheet))
                .onKeys { key ->
                    if (key.isLeftKey || key.isMenuKey) {
                        if (!key.isRepeat) onClose()
                        true
                    } else {
                        false
                    }
                }
                .padding(vertical = 14.dp),
        ) {
            Text(title, Modifier.padding(horizontal = 20.dp), style = Tsr.type.title, color = colors.fg)
            Spacer(Modifier.height(10.dp))
            Column(Modifier.padding(horizontal = 8.dp)) {
                for (choice in choices) {
                    val current = choice.id == selectedId
                    FocusBox(
                        onClick = { onChosen(choice.id) },
                        modifier = Modifier.fillMaxWidth().height(40.dp).defaultFocus(current),
                        shape = RowShape,
                        fill = true,
                    ) { focused ->
                        val ink = if (focused) colors.accentFg else colors.fg
                        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(choice.label, Modifier.weight(1f), style = Tsr.type.body, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (current) {
                                Icon(
                                    painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(16.dp),
                                    tint = if (focused) colors.accentFg else colors.accentText,
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}
