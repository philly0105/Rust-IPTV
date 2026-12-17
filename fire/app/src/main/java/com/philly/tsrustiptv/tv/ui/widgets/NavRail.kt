// The nav rail of top-level screens: icons while collapsed, icons and labels once it has focus.
// Left from a screen's leftmost column moves focus into it; Right or Back leaves it.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.focusGroup
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.ui.RailItem
import com.philly.tsrustiptv.tv.ui.Tsr

/**
 * `selectedId` is the rail id of the screen that is open. `onChosen` gets the id of the item
 * Select was pressed on; `onFocusChanged` tells when the rail gains and loses focus.
 */
@Composable
fun NavRail(
    items: List<RailItem>,
    selectedId: String?,
    onChosen: (String) -> Unit,
    modifier: Modifier = Modifier,
    onFocusChanged: (Boolean) -> Unit = {},
) {
    var expanded by remember { mutableStateOf(false) }
    val colors = Tsr.colors
    val width by animateDpAsState(if (expanded) Tsr.layout.railExpanded else Tsr.layout.railCollapsed, tween(Tsr.layout.focusMs), label = "rail")
    val requesters = remember(items) { items.associate { it.id to FocusRequester() } }
    val selected = requesters[selectedId] ?: requesters.values.first()
    Box(
        modifier
            .fillMaxHeight()
            .width(width)
            .background(if (expanded) colors.surface2 else colors.surface)
            .clipToBounds(),
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .padding(start = 36.dp, end = 12.dp)
                .onFocusChanged {
                    if (expanded != it.hasFocus) {
                        expanded = it.hasFocus
                        onFocusChanged(it.hasFocus)
                    }
                }
                .focusProperties {
                    // Opening the rail lands on the open screen's item, wherever it was left.
                    onEnter = {
                        if (requestedFocusDirection != FocusDirection.Enter && !expanded) {
                            try {
                                if (selected.requestFocus(FocusDirection.Enter)) cancelFocusChange()
                            } catch (e: IllegalStateException) {
                                // Not placed yet: the nearest item takes focus.
                            }
                        }
                    }
                }
                .focusGroup(),
            verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
        ) {
            for (item in items) {
                val isCurrent = item.id == selectedId
                FocusBox(
                    onClick = { onChosen(item.id) },
                    modifier = Modifier.fillMaxWidth().height(40.dp).semantics { this.selected = isCurrent }.focusRequester(requesters.getValue(item.id)),
                    shape = RoundedCornerShape(10.dp),
                    fill = true,
                    selected = isCurrent,
                ) { focused ->
                    val ink = when {
                        focused -> colors.accentFg
                        isCurrent -> colors.accent
                        else -> colors.fgMuted
                    }
                    Row(Modifier.padding(start = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(painterResource(item.icon), contentDescription = stringResource(item.label), modifier = Modifier.size(24.dp), tint = ink)
                        Spacer(Modifier.width(14.dp))
                        Text(
                            stringResource(item.label), Modifier.alpha(if (expanded) 1f else 0f), style = Tsr.type.body, color = ink, maxLines = 1, softWrap = false,
                            fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                        )
                    }
                    if (isCurrent && !focused) {
                        Box(Modifier.align(Alignment.CenterStart).width(3.dp).height(18.dp).background(colors.accent, RoundedCornerShape(2.dp)))
                    }
                }
            }
        }
    }
}
