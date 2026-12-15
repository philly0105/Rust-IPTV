// ContextMenu and ConfirmDialog. Screens open them through the navigator (`nav.menu`,
// `nav.confirm`), which closes the dialog before it reports the choice.
package com.philly.tsrustiptv.tv.ui.widgets

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.onKeys

/** One line of a [ContextMenu]. `checked` draws a tick (a toggle that is on). */
data class MenuItem(val id: String, val label: String, val checked: Boolean = false, val danger: Boolean = false)

/** The dimmed backdrop every dialog sits on; Back calls `onBack`. */
@Composable
fun DialogScrim(onBack: () -> Unit, contentAlignment: Alignment = Alignment.Center, content: @Composable BoxScope.() -> Unit) {
    Box(
        Modifier
            .fillMaxSize()
            .background(Tsr.colors.scrim)
            .onKeys { key ->
                if (key.isBackKey) {
                    if (!key.isRepeat) onBack()
                    true
                } else {
                    false
                }
            },
        contentAlignment = contentAlignment,
        content = content,
    )
}

/**
 * A menu for the focused thing: a title and a list of choices on a panel at the right. Select
 * reports the choice's id to `onChosen`; Back calls `onClose`.
 */
@Composable
fun ContextMenu(title: String, items: List<MenuItem>, onChosen: (id: String) -> Unit, onClose: () -> Unit) {
    val colors = Tsr.colors
    DialogScrim(onBack = onClose, contentAlignment = Alignment.CenterEnd) {
        Column(
            Modifier
                .padding(end = Tsr.layout.safeX)
                .width(300.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(colors.surface2)
                .padding(vertical = 14.dp),
        ) {
            if (title.isNotEmpty()) {
                Text(
                    title, Modifier.padding(horizontal = 20.dp), style = Tsr.type.title, color = colors.fg,
                    maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Spacer(Modifier.height(10.dp))
            }
            LazyColumn(Modifier.heightIn(max = 380.dp).padding(horizontal = 8.dp)) {
                itemsIndexed(items, key = { _, item -> item.id }) { index, item ->
                    FocusBox(
                        onClick = { onChosen(item.id) },
                        modifier = Modifier.fillMaxWidth().height(38.dp).defaultFocus(index == 0),
                        fill = true,
                    ) { focused ->
                        val ink = when {
                            focused -> colors.accentFg
                            item.danger -> colors.danger
                            else -> colors.fg
                        }
                        Row(Modifier.padding(horizontal = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                            Text(item.label, Modifier.weight(1f), style = Tsr.type.body, color = ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (item.checked) {
                                Icon(painterResource(R.drawable.ic_check), contentDescription = null, modifier = Modifier.size(16.dp), tint = ink)
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * A question with two buttons. `onResult` gets true for the confirm button, false for cancel and
 * Back. With `danger` the confirm label is red and cancel has focus first.
 */
@Composable
fun ConfirmDialog(
    title: String,
    message: String = "",
    confirmLabel: String? = null,
    cancelLabel: String? = null,
    danger: Boolean = false,
    onResult: (confirmed: Boolean) -> Unit,
) {
    val colors = Tsr.colors
    DialogScrim(onBack = { onResult(false) }) {
        Column(
            Modifier
                .width(450.dp)
                .clip(RoundedCornerShape(10.dp))
                .background(colors.surface2)
                .padding(28.dp),
        ) {
            Text(title, style = Tsr.type.headline, color = colors.fg)
            if (message.isNotEmpty()) {
                Spacer(Modifier.height(10.dp))
                Text(message, style = Tsr.type.body, color = colors.fgMuted)
            }
            Spacer(Modifier.height(24.dp))
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp, Alignment.End)) {
                ActionButton(cancelLabel ?: stringResource(R.string.common_cancel), { onResult(false) }, Modifier.defaultFocus(danger))
                ActionButton(confirmLabel ?: stringResource(R.string.common_ok), { onResult(true) }, Modifier.defaultFocus(!danger), danger = danger)
            }
        }
    }
}
