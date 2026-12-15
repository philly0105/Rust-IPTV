// What every screen shows until its area lands: its name, its params, and buttons that exercise
// the shell (menu, confirm, keyboard, PIN, push, close). Delete this file once no screen uses it.
package com.philly.tsrustiptv.tv.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.MenuItem
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

/**
 * `detail` is a line about the params the screen got. `extra` adds the screen's own buttons above
 * the shared ones; when it holds the default focus, pass `focusFirst = false`.
 */
@Composable
fun PlaceholderScreen(
    title: String,
    detail: String = "",
    focusFirst: Boolean = true,
    extra: @Composable ColumnScope.() -> Unit = {},
) {
    val nav = LocalNav.current
    val entry = LocalScreen.current
    val context = LocalContext.current
    val topLevel = Rail.idOf(entry.route) != null
    val pushed = nav.stack.firstOrNull() !== entry

    val select = Hint(stringResource(R.string.hint_ok), stringResource(R.string.hint_select))
    val options = Hint(stringResource(R.string.hint_options), stringResource(R.string.hint_options_label))
    val back = Hint(stringResource(R.string.hint_back), stringResource(R.string.common_back))
    if (topLevel && !pushed) {
        ScreenHints(select, options, Hint(stringResource(R.string.hint_left), stringResource(R.string.hint_menu)), back)
    } else {
        ScreenHints(select, options, back)
    }

    OnResult { result ->
        nav.toast(context.getString(R.string.placeholder_result, "${result.from} ${result.value ?: ""}".trim()))
    }

    fun askToConfirm() {
        nav.confirm(title, context.getString(R.string.placeholder_confirm_message), context.getString(R.string.common_delete), danger = true) { yes ->
            nav.toast(context.getString(if (yes) R.string.placeholder_confirmed else R.string.placeholder_cancelled))
        }
    }

    fun openMenu() {
        val items = listOf(
            MenuItem("first", context.getString(R.string.placeholder_first)),
            MenuItem("second", context.getString(R.string.placeholder_second), checked = true),
            MenuItem("third", context.getString(R.string.placeholder_third), danger = true),
        )
        // The third choice asks to confirm: a dialog opened from a dialog's choice.
        nav.menu(title, items) { id ->
            if (id == "third") askToConfirm() else nav.toast(context.getString(R.string.placeholder_chose, id))
        }
    }

    Column(
        Modifier
            .fillMaxSize()
            .padding(start = if (topLevel && !pushed) Tsr.layout.contentX else Tsr.layout.safeX, top = Tsr.layout.safeY, end = Tsr.layout.safeX),
    ) {
        Text(title, style = Tsr.type.display, color = Tsr.colors.fg)
        Text(stringResource(R.string.placeholder_note), style = Tsr.type.body, color = Tsr.colors.fgMuted)
        if (detail.isNotEmpty()) Text(detail, style = Tsr.type.caption, color = Tsr.colors.fgSubtle)
        Spacer(Modifier.height(16.dp))
        Column(Modifier.width(260.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            extra()
            ActionButton(stringResource(R.string.placeholder_menu), ::openMenu, Modifier.defaultFocus(focusFirst), onMenu = ::openMenu)
            ActionButton(stringResource(R.string.placeholder_confirm), ::askToConfirm)
            ActionButton(stringResource(R.string.placeholder_keyboard), {
                nav.keyboard(title, context.getString(R.string.placeholder_note)) { typed ->
                    nav.toast(context.getString(R.string.placeholder_typed, typed), ToastKind.Success)
                }
            })
            ActionButton(stringResource(R.string.placeholder_pin), {
                nav.pin(context.getString(R.string.par_unlock_title), context.getString(R.string.placeholder_pin_is)) { pin ->
                    if (pin == "1234") {
                        nav.toast(context.getString(R.string.placeholder_confirmed), ToastKind.Success)
                        null
                    } else {
                        context.getString(R.string.par_wrong_pin)
                    }
                }
            })
            ActionButton(stringResource(R.string.placeholder_push), { nav.push(Route.PhoneAdd) })
            if (pushed) ActionButton(stringResource(R.string.placeholder_close), { nav.close(title) })
        }
    }
}
