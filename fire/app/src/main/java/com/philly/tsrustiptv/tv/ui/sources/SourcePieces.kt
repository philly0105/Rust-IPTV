// The pieces the sources screens share (the Roku SourceChoiceCard, SourceFieldRow and
// SourceListRow, and the status panel of the editor and the phone screen).
package com.philly.tsrustiptv.tv.ui.sources

import androidx.annotation.DrawableRes
import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.widgets.FocusBox
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.Spinner

private val cardShape = RoundedCornerShape(8.dp)

/**
 * A type or action icon on a rounded tile: on the accent while `active` (the card or row has
 * focus), else on a quiet surface. `busy` turns the icon into a spinner.
 */
@Composable
fun IconTile(@DrawableRes icon: Int, active: Boolean, modifier: Modifier = Modifier, size: Dp = 36.dp, busy: Boolean = false) {
    val colors = Tsr.colors
    val background by animateColorAsState(if (active) colors.accent else colors.surface3, tween(Tsr.layout.focusMs), label = "tile")
    Box(modifier.size(size).clip(RoundedCornerShape(size / 4)).background(background), contentAlignment = Alignment.Center) {
        if (busy) {
            Spinner(size = size * 0.55f)
        } else {
            Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(size * 0.55f), tint = if (active) colors.accentFg else colors.fgMuted)
        }
    }
}

/**
 * A choice with an icon, a title and a line or two of text: tall (icon on top; it grows on focus)
 * or `compact` (icon at the left, one line of text). `badge` marks the recommended one; `busy`
 * shows a spinner in place of the icon while the choice is under way.
 */
@Composable
fun ChoiceCard(
    title: String,
    text: String,
    @DrawableRes icon: Int,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    badge: String = "",
    compact: Boolean = false,
    busy: Boolean = false,
    onMenu: (() -> Unit)? = null,
    onFocus: ((Boolean) -> Unit)? = null,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val scale by animateFloatAsState(if (focused && !compact) Tsr.layout.focusScale else 1f, tween(Tsr.layout.focusMs), label = "grow")
    FocusBox(
        onClick = onClick,
        modifier = Modifier.graphicsLayer {
            scaleX = scale
            scaleY = scale
        }.then(modifier),
        onMenu = onMenu,
        shape = cardShape,
        selected = focused,
        background = colors.surface2,
        contentAlignment = Alignment.TopStart,
        onFocus = {
            focused = it
            onFocus?.invoke(it)
        },
    ) { _ ->
        val textColor = if (focused) colors.fg else colors.fgMuted
        if (compact) {
            Row(Modifier.fillMaxHeight().padding(horizontal = 14.dp), verticalAlignment = Alignment.CenterVertically) {
                IconTile(icon, active = focused, busy = busy)
                Spacer(Modifier.width(14.dp))
                Column(Modifier.weight(1f)) {
                    Text(title, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    Text(text, style = Tsr.type.caption, color = textColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
                }
                if (badge.isNotEmpty()) {
                    Spacer(Modifier.width(8.dp))
                    Badge(badge)
                }
            }
        } else {
            Column(Modifier.padding(18.dp)) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                    IconTile(icon, active = focused, size = 44.dp, busy = busy)
                    Spacer(Modifier.weight(1f))
                    if (badge.isNotEmpty()) Badge(badge)
                }
                Spacer(Modifier.height(14.dp))
                Text(title, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
                Spacer(Modifier.height(4.dp))
                Text(text, style = Tsr.type.body, color = textColor, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun Badge(text: String) {
    Box(Modifier.clip(RoundedCornerShape(50)).background(Tsr.colors.accent).padding(horizontal = 10.dp, vertical = 3.dp)) {
        Text(text, style = Tsr.type.caption, fontWeight = FontWeight.SemiBold, color = Tsr.colors.accentFg, maxLines = 1)
    }
}

/**
 * One field of the editor: its label, its value (`placeholder` when that is a stand-in for an
 * empty one) and a note under it: the error (red, with a bar at the left), else the warning,
 * else the hint while the row has focus.
 */
@Composable
fun FieldRow(
    label: String,
    value: String,
    placeholder: Boolean,
    hint: String,
    error: String,
    warning: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    FocusBox(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().height(62.dp).clip(cardShape),
        shape = cardShape,
        selected = focused,
        background = colors.surface2,
        onFocus = { focused = it },
    ) { _ ->
        if (error.isNotEmpty()) Box(Modifier.width(3.dp).fillMaxHeight().background(colors.danger))
        Row(Modifier.padding(start = 16.dp, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(label, style = Tsr.type.caption, color = if (focused) colors.fg else colors.fgMuted, maxLines = 1)
                Text(
                    value, style = Tsr.type.body, fontWeight = FontWeight.SemiBold,
                    color = if (placeholder) colors.fgSubtle else colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
                val note = when {
                    error.isNotEmpty() -> error
                    warning.isNotEmpty() -> warning
                    focused -> hint
                    else -> ""
                }
                val noteColor = when {
                    error.isNotEmpty() -> colors.danger
                    warning.isNotEmpty() -> colors.accentText
                    else -> colors.fgSubtle
                }
                Text(note, style = Tsr.type.caption, color = noteColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.width(10.dp))
            Icon(
                painterResource(R.drawable.ic_sources_keyboard), contentDescription = null, modifier = Modifier.size(18.dp),
                tint = if (focused) colors.accentText else colors.fgSubtle,
            )
        }
    }
}

/**
 * One row of the Sources list: a source (or "Add source") on its type's tile, with `detail` (its
 * type) and its `counts` (icon and number) under the name, and what its catalog is doing at the
 * right. `tone` is accent, bad or muted; `progress` below 0 hides the sync's bar; `current` marks
 * the row whose panel has focus.
 */
@Composable
fun SourceListRow(
    @DrawableRes icon: Int,
    title: String,
    detail: String,
    counts: List<Pair<Int, String>>,
    status: String,
    tone: String,
    progress: Float,
    current: Boolean,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    FocusBox(
        onClick = onClick,
        modifier = modifier.fillMaxWidth().height(64.dp).clip(cardShape),
        onMenu = onMenu,
        shape = cardShape,
        selected = focused || current,
        background = colors.surface2,
        onFocus = {
            focused = it
            onFocus(it)
        },
    ) { _ ->
        if (current && !focused) Box(Modifier.width(3.dp).fillMaxHeight().background(colors.accent))
        Row(Modifier.padding(start = 14.dp, end = 14.dp), verticalAlignment = Alignment.CenterVertically) {
            IconTile(icon, active = focused)
            Spacer(Modifier.width(14.dp))
            Column(Modifier.weight(1f)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(
                        title, Modifier.weight(1f), style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    if (status.isNotEmpty()) {
                        Spacer(Modifier.width(10.dp))
                        val statusColor = when (tone) {
                            "bad" -> colors.danger
                            "accent" -> colors.accentText
                            else -> colors.fgSubtle
                        }
                        Text(status, Modifier.widthIn(max = 170.dp), style = Tsr.type.caption, color = statusColor, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
                Spacer(Modifier.height(2.dp))
                Row(verticalAlignment = Alignment.CenterVertically) {
                    val ink = if (focused || current) colors.fgMuted else colors.fgSubtle
                    Text(detail, style = Tsr.type.caption, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    for ((glyph, count) in counts) {
                        Spacer(Modifier.width(12.dp))
                        Icon(painterResource(glyph), contentDescription = null, modifier = Modifier.size(13.dp), tint = ink)
                        Spacer(Modifier.width(4.dp))
                        Text(count, style = Tsr.type.caption, color = ink, maxLines = 1)
                    }
                }
                if (progress >= 0f) {
                    Spacer(Modifier.height(5.dp))
                    ProgressBar(progress, Modifier.fillMaxWidth())
                }
            }
        }
    }
}

/**
 * The panel that says what is happening to a source: a spinner while `busy`, else the icon in
 * its colour; a title, a line or two of text, the sync's bar (`progress` below 0 hides it), a
 * note, and the buttons that fit the moment.
 */
@Composable
fun StatusPanel(
    busy: Boolean,
    @DrawableRes icon: Int,
    iconColor: Color,
    title: String,
    text: String,
    progress: Float,
    note: String,
    modifier: Modifier = Modifier,
    buttons: @Composable RowScope.() -> Unit,
) {
    val colors = Tsr.colors
    Column(modifier.clip(RoundedCornerShape(10.dp)).background(colors.surface2).padding(20.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            if (busy) {
                Spinner(size = 26.dp)
            } else {
                Icon(painterResource(icon), contentDescription = null, modifier = Modifier.size(26.dp), tint = iconColor)
            }
            Spacer(Modifier.width(14.dp))
            Text(title, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.height(10.dp))
        Text(text, style = Tsr.type.body, color = colors.fgMuted, maxLines = 4, overflow = TextOverflow.Ellipsis)
        if (progress >= 0f) {
            Spacer(Modifier.height(12.dp))
            ProgressBar(progress, Modifier.fillMaxWidth(), height = 4.dp)
        }
        if (note.isNotEmpty()) {
            Spacer(Modifier.height(8.dp))
            Text(note, style = Tsr.type.caption, color = colors.fgSubtle, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        Spacer(Modifier.weight(1f))
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically, content = buttons)
    }
}
