// The on-screen keyboard and the PIN pad, both driven by the D-pad. A paired or emulator keyboard
// types into them directly. Screens open them through `nav.keyboard` and `nav.pin`.
package com.philly.tsrustiptv.tv.ui.widgets

import android.view.InputDevice
import android.view.KeyCharacterMap
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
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
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEvent
import androidx.compose.ui.input.key.key
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.onPreviewKeys

private const val MAX_TEXT = 1024

private val digitRow = "1234567890".map { it.toString() }
private val letterRows = listOf("qwertyuiop", "asdfghjkl@", "zxcvbnm.-_").map { row -> row.map { it.toString() } }
private val symbolRows = listOf("!#$%&*()+=", "/:;?'\",~[]", "\\|<>{}^`  ").map { row -> row.map { it.toString() } }

/** True for Enter from a real or emulated keyboard (on a remote, Enter is Select). */
private fun KeyEvent.isKeyboardEnter(): Boolean {
    if (key != Key.Enter && key != Key.NumPadEnter) return false
    val native = nativeKeyEvent
    return native.deviceId == KeyCharacterMap.VIRTUAL_KEYBOARD || native.device?.keyboardType == InputDevice.KEYBOARD_TYPE_ALPHABETIC
}

/** The character a hardware key types, or null (D-pad, media and control keys type nothing). */
private fun KeyEvent.typedChar(): Char? {
    val code = nativeKeyEvent.unicodeChar
    if (code < 32 || code == 127 || code and KeyCharacterMap.COMBINING_ACCENT != 0) return null
    if (key == Key.DirectionCenter) return null
    return code.toChar()
}

/**
 * A keyboard for one line of text: digits, letters, a symbols page and Space, Delete, Clear and
 * Done. Rewind deletes a character, Play/Pause is Done, Back cancels. `secure` shows dots.
 */
@Composable
fun KeyboardDialog(
    title: String,
    message: String = "",
    text: String = "",
    secure: Boolean = false,
    onSubmit: (text: String) -> Unit,
    onCancel: () -> Unit,
) {
    var value by remember { mutableStateOf(text) }
    var shift by remember { mutableStateOf(false) }
    var symbols by remember { mutableStateOf(false) }
    val colors = Tsr.colors

    fun type(s: String) {
        if (value.length + s.length <= MAX_TEXT) value += s
    }

    fun delete() {
        value = value.dropLast(1)
    }

    DialogScrim(onBack = onCancel) {
        Column(
            Modifier
                .width(600.dp)
                .dialogPanel()
                .onPreviewKeys { event ->
                    val typed = event.typedChar()
                    when {
                        event.isBackKey -> false
                        event.key == Key.Backspace || event.isRewKey -> {
                            delete()
                            true
                        }
                        event.isKeyboardEnter() || event.isPlayKey -> {
                            if (!event.isRepeat) onSubmit(value)
                            true
                        }
                        typed != null && event.key != Key.Enter && event.key != Key.NumPadEnter -> {
                            type(typed.toString())
                            true
                        }
                        else -> false
                    }
                }
                .padding(24.dp),
        ) {
            Text(title, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, maxLines = 1, overflow = TextOverflow.Ellipsis)
            if (message.isNotEmpty()) {
                Spacer(Modifier.height(4.dp))
                Text(message, style = Tsr.type.caption, color = colors.fgMuted, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(14.dp))
            // What is typed is read inside the field alone, so a character composes the field
            // again and leaves the keys as they are.
            KeyboardField(secure) { value }
            Spacer(Modifier.height(16.dp))
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                val rows = listOf(digitRow) + if (symbols) symbolRows else letterRows
                rows.forEachIndexed { r, row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        row.forEachIndexed { c, k ->
                            val label = if (shift && !symbols) k.uppercase() else k
                            if (k == " ") {
                                Spacer(Modifier.weight(1f))
                            } else {
                                Keycap(label, Modifier.weight(1f).defaultFocus(r == 1 && c == 0)) { type(label) }
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Keycap(stringResource(R.string.kb_shift), Modifier.weight(1.5f), active = shift && !symbols) { shift = !shift }
                    Keycap(stringResource(if (symbols) R.string.kb_letters else R.string.kb_symbols), Modifier.weight(1.5f)) { symbols = !symbols }
                    Keycap(stringResource(R.string.kb_space), Modifier.weight(3f)) { type(" ") }
                    Keycap(stringResource(R.string.kb_delete), Modifier.weight(1.5f)) { delete() }
                    Keycap(stringResource(R.string.kb_clear), Modifier.weight(1.5f)) { value = "" }
                    Keycap(stringResource(R.string.kb_done), Modifier.weight(1.5f), strong = true) { onSubmit(value) }
                }
            }
            Spacer(Modifier.height(16.dp))
            KeyHints(
                listOf(
                    Hint(stringResource(R.string.hint_ok), stringResource(R.string.kb_hint_type)),
                    Hint(stringResource(R.string.hint_play), stringResource(R.string.kb_done)),
                    Hint(stringResource(R.string.hint_rew), stringResource(R.string.kb_delete)),
                    Hint(stringResource(R.string.hint_back), stringResource(R.string.common_cancel)),
                ),
            )
        }
    }
}

/**
 * The line being typed (`typed` is read here): its end stays in view, with an accent caret after
 * it and an accent underline that marks it as the field being typed into. `secure` shows dots.
 */
@Composable
private fun KeyboardField(secure: Boolean, typed: () -> String) {
    val colors = Tsr.colors
    val fieldShape = RoundedCornerShape(8.dp)
    Box(
        Modifier
            .fillMaxWidth()
            .height(44.dp)
            .clip(fieldShape)
            .background(colors.bg)
            .border(1.dp, colors.edge, fieldShape)
            .bottomEdge(colors.accent, 2.dp)
            .padding(horizontal = 14.dp),
        contentAlignment = Alignment.CenterStart,
    ) {
        val value = typed()
        val shown = if (secure) "•".repeat(value.length) else value
        Text(
            buildAnnotatedString {
                append(shown.takeLast(56))
                withStyle(SpanStyle(color = colors.accentText)) { append("▏") }
            },
            style = Tsr.type.title, color = colors.fg, maxLines = 1, softWrap = false,
        )
    }
}

/** The resting colour of a key: a step off the dialog panel in every theme. */
@Composable
private fun keyColor() = if (Tsr.colors.isLight) Tsr.colors.surface2 else Tsr.colors.surface3

/**
 * One key: accent fill while focused. `active` (Shift on) shows the selected colour and a bold
 * label; `strong` (Done) shows its label in the accent.
 */
@Composable
private fun RowScope.Keycap(label: String, modifier: Modifier, active: Boolean = false, strong: Boolean = false, onClick: () -> Unit) {
    val colors = Tsr.colors
    FocusBox(
        onClick = onClick,
        modifier = modifier.height(38.dp),
        fill = true,
        selected = active,
        background = keyColor(),
        contentAlignment = Alignment.Center,
    ) { focused ->
        Text(
            label, style = Tsr.type.body, maxLines = 1, softWrap = false, textAlign = TextAlign.Center,
            fontWeight = if (strong || active) FontWeight.SemiBold else FontWeight.Medium,
            color = when {
                focused -> colors.accentFg
                strong -> colors.accentText
                else -> colors.fg
            },
        )
    }
}

/** One dot per digit: filled as it is typed (`filled` is read here), an outlined ring while empty. */
@Composable
private fun PinDots(length: Int, filled: () -> Int) {
    val colors = Tsr.colors
    val typed = filled()
    Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
        repeat(length) { i ->
            val dot = Modifier.size(16.dp).clip(CircleShape)
            Box(if (i < typed) dot.background(colors.accent) else dot.border(2.dp, colors.fgSubtle, CircleShape))
        }
    }
}

/**
 * A digit pad. Once `length` digits are in, `onSubmit` gets them and answers null (the caller
 * closes the dialog) or an error line to show before the next try.
 */
@Composable
fun PinDialog(
    title: String,
    message: String = "",
    length: Int = 4,
    onSubmit: (pin: String) -> String?,
    onCancel: () -> Unit,
) {
    var pin by remember { mutableStateOf("") }
    var error by remember { mutableStateOf("") }
    val colors = Tsr.colors

    fun digit(d: String) {
        if (pin.length >= length) return
        pin += d
        if (pin.length == length) {
            val answer = onSubmit(pin)
            if (answer != null) {
                error = answer
                pin = ""
            }
        }
    }

    DialogScrim(onBack = onCancel) {
        Column(
            Modifier
                .width(380.dp)
                .dialogPanel()
                .onPreviewKeys { event ->
                    val typed = event.typedChar()
                    when {
                        event.key == Key.Backspace || event.isRewKey -> {
                            pin = pin.dropLast(1)
                            true
                        }
                        typed != null && typed in '0'..'9' -> {
                            if (!event.isRepeat) digit(typed.toString())
                            true
                        }
                        else -> false
                    }
                }
                .padding(28.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(title, style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg, textAlign = TextAlign.Center)
            if (message.isNotEmpty()) {
                Spacer(Modifier.height(6.dp))
                Text(message, style = Tsr.type.caption, color = colors.fgMuted, textAlign = TextAlign.Center, maxLines = 3, overflow = TextOverflow.Ellipsis)
            }
            Spacer(Modifier.height(18.dp))
            // How many digits are in is read inside the dots alone, so a digit composes the dots
            // again and leaves the pad as it is.
            PinDots(length) { pin.length }
            Spacer(Modifier.height(8.dp))
            Text(error, Modifier.height(34.dp), style = Tsr.type.caption, color = colors.danger, textAlign = TextAlign.Center, maxLines = 2)
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (row in listOf("123", "456", "789")) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        for (d in row) Keycap(d.toString(), Modifier.width(72.dp).defaultFocus(d == '1')) { digit(d.toString()) }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Spacer(Modifier.width(72.dp))
                    Keycap("0", Modifier.width(72.dp)) { digit("0") }
                    FocusBox(
                        onClick = { pin = pin.dropLast(1) },
                        modifier = Modifier.width(72.dp).height(38.dp),
                        fill = true,
                        background = keyColor(),
                        contentAlignment = Alignment.Center,
                    ) { focused ->
                        Icon(
                            painterResource(R.drawable.ic_backspace), contentDescription = stringResource(R.string.kb_delete),
                            modifier = Modifier.size(20.dp), tint = if (focused) colors.accentFg else colors.fg,
                        )
                    }
                }
            }
        }
    }
}
