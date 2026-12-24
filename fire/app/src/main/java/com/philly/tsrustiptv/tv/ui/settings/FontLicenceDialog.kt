// Settings > About > Fonts: the licences of the display faces the Streaming pages bundle, read from
// assets/licenses/fonts as each face's upstream ships them. Every face is named in its own type
// with its copyright line; faces that share a licence text are listed together above one copy of
// it, so thirteen near-identical copies of the SIL Open Font License do not bury the names.
package com.philly.tsrustiptv.tv.ui.settings

import android.content.Context
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.animateScrollBy
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.Font
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.isChannelDownKey
import com.philly.tsrustiptv.tv.ui.isChannelUpKey
import com.philly.tsrustiptv.tv.ui.isDownKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isLeftKey
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.isRightKey
import com.philly.tsrustiptv.tv.ui.isUpKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.streaming.look.FaceFile
import com.philly.tsrustiptv.tv.ui.streaming.look.FaceSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.Faces
import com.philly.tsrustiptv.tv.ui.widgets.DialogScrim
import com.philly.tsrustiptv.tv.ui.widgets.KeyHints
import com.philly.tsrustiptv.tv.ui.widgets.Spinner
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import com.philly.tsrustiptv.tv.ui.widgets.dialogPanel
import com.philly.tsrustiptv.tv.ui.widgets.focusRing
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Where the licence of a face starts in its file; what comes before it is the copyright notice. */
private const val LICENCE_START = "This Font Software is licensed under the SIL Open Font License"

/** The app's own typeface (ui/Theme.kt, Geist), listed before the faces of the Streaming pages. */
private val APP_FACE = FaceSpec("Geist", listOf(FaceFile(R.font.geist_400, 400), FaceFile(R.font.geist_600, 600)))

/** How far Up and Down move the text. */
private val LINE_STEP = 56.dp

/** One face: its name, its copyright notice, and the family to draw the name in. */
private class FaceNotice(val face: FaceSpec, val notice: String)

/** Faces whose files carry the same licence text, and that text once. */
private class LicenceGroup(val faces: List<FaceNotice>, val text: String)

/** The licence file's name for a face: "Source Sans 3" is source-sans-3.txt. */
internal fun licenceFileOf(face: FaceSpec): String = face.name.lowercase().replace(' ', '-') + ".txt"

/**
 * A licence file as text: read as UTF-8 (Bebas Neue's copyright sign), its line ends made "\n"
 * (two files ship with CRLF), and trailing space trimmed from each line.
 */
internal fun normaliseLicence(bytes: ByteArray): String =
    String(bytes, Charsets.UTF_8)
        .removePrefix("\uFEFF")
        .replace("\r\n", "\n")
        .replace('\r', '\n')
        .lines()
        .joinToString("\n") { it.trimEnd() }
        .trim()

private fun readGroups(context: Context): List<LicenceGroup> {
    val byText = LinkedHashMap<String, MutableList<FaceNotice>>()
    val textOf = HashMap<String, String>()
    for (face in listOf(APP_FACE) + Faces.all) {
        val text = try {
            context.assets.open("licenses/fonts/" + licenceFileOf(face)).use { normaliseLicence(it.readBytes()) }
        } catch (e: Exception) {
            // A face without its file is left out rather than shown with no licence.
            continue
        }
        val at = text.indexOf(LICENCE_START)
        val notice = if (at > 0) text.substring(0, at).trim() else ""
        val body = if (at >= 0) text.substring(at) else text
        // Compared with the line breaks and spacing folded, so a reflowed copy counts as the same.
        val fold = body.split(Regex("\\s+")).joinToString(" ")
        byText.getOrPut(fold) { ArrayList() }.add(FaceNotice(face, notice))
        textOf.putIfAbsent(fold, body)
    }
    return byText.map { (fold, faces) -> LicenceGroup(faces, textOf.getValue(fold)) }
}

/**
 * The font licences in one scrolling panel. Up and Down scroll, Rewind and Fast forward page,
 * Back (or Left) closes. The files are read off the main thread.
 */
@Composable
fun FontLicenceDialog(onClose: () -> Unit) {
    val context = LocalContext.current
    val colors = Tsr.colors
    val scope = rememberCoroutineScope()
    val scroll = rememberScrollState()
    val density = LocalDensity.current
    var groups by remember { mutableStateOf<List<LicenceGroup>?>(null) }
    var viewport by remember { mutableStateOf(0) }

    LaunchedEffect(Unit) {
        groups = withContext(Dispatchers.IO) { readGroups(context) }
    }

    fun by(px: Float) {
        scope.launch { scroll.animateScrollBy(px, tween(180)) }
    }
    val step = with(density) { LINE_STEP.toPx() }
    // A page keeps one step of the last page in view, so the reader does not lose their line.
    val page = (viewport - step).coerceAtLeast(step)

    DialogScrim(onBack = onClose) {
        Column(
            Modifier
                .width(680.dp)
                .height(452.dp)
                .dialogPanel()
                .padding(top = 18.dp, bottom = 12.dp),
        ) {
            Text(
                stringResource(R.string.settings_fonts_title),
                Modifier.padding(horizontal = 24.dp),
                style = Tsr.type.title,
                color = colors.fg,
            )
            Spacer(Modifier.height(10.dp))
            Box(Modifier.weight(1f).fillMaxWidth().padding(horizontal = 12.dp)) {
                val loaded = groups
                if (loaded == null) {
                    Spinner(Modifier.align(Alignment.Center))
                } else {
                    // The text is one focus target: the ring says the panel has the remote.
                    Box(
                        Modifier
                            .fillMaxSize()
                            .onSizeChanged { viewport = it.height }
                            .onKeys { key ->
                                when {
                                    key.isUpKey -> by(-step).let { true }
                                    key.isDownKey -> by(step).let { true }
                                    key.isRewKey || key.isChannelUpKey -> by(-page).let { true }
                                    key.isFwdKey || key.isChannelDownKey -> by(page).let { true }
                                    key.isLeftKey -> onClose().let { true }
                                    // Nothing to the right: keep focus inside the panel.
                                    key.isRightKey -> true
                                    else -> false
                                }
                            }
                            .defaultFocus()
                            .focusRing(shape = RoundedCornerShape(14.dp)),
                    ) {
                        Column(
                            Modifier
                                .fillMaxSize()
                                .padding(6.dp)
                                .clip(RoundedCornerShape(6.dp))
                                .verticalScroll(scroll)
                                .padding(start = 12.dp, end = 22.dp, top = 8.dp, bottom = 16.dp),
                        ) {
                            loaded.forEachIndexed { i, group ->
                                if (i > 0) {
                                    Spacer(Modifier.height(18.dp))
                                    Box(Modifier.fillMaxWidth().height(1.dp).background(colors.edge))
                                    Spacer(Modifier.height(18.dp))
                                }
                                group.faces.forEach { FaceHeading(it) }
                                Spacer(Modifier.height(6.dp))
                                Text(group.text, style = Tsr.type.caption, color = colors.fgMuted)
                            }
                        }
                        ScrollThumb(scroll.value, scroll.maxValue, viewport, Modifier.align(Alignment.CenterEnd).padding(end = 10.dp))
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
            KeyHints(
                listOf(
                    Hint(stringResource(R.string.hint_revfwd), stringResource(R.string.hint_page)),
                    Hint(stringResource(R.string.hint_back), stringResource(R.string.hint_close)),
                ),
                Modifier.padding(horizontal = 24.dp),
            )
        }
    }
}

/** A face's name drawn in the face itself, and its copyright notice under it. */
@Composable
private fun FaceHeading(item: FaceNotice) {
    val colors = Tsr.colors
    val family = remember(item.face) { FontFamily(item.face.files.map { Font(it.res, FontWeight(it.weight)) }) }
    val weight = FontWeight(item.face.files.first().weight)
    Column(Modifier.padding(bottom = 10.dp)) {
        Text(item.face.name, style = Tsr.type.title.copy(fontFamily = family, fontWeight = weight, fontSize = 22.sp), color = colors.fg)
        if (item.notice.isNotEmpty()) Text(item.notice, style = Tsr.type.caption, color = colors.fgMuted)
    }
}

/** Where the reader is in the text: a thin bar in the accent along the panel's right edge. */
@Composable
private fun ScrollThumb(value: Int, max: Int, viewport: Int, modifier: Modifier) {
    if (max <= 0 || viewport <= 0) return
    val density = LocalDensity.current
    val track = with(density) { viewport.toDp() } - 24.dp
    val total = viewport + max
    val thumb = (track * (viewport.toFloat() / total)).coerceAtLeast(24.dp)
    val offset = (track - thumb) * (value.toFloat() / max)
    Box(modifier.width(3.dp).fillMaxHeight().padding(vertical = 12.dp)) {
        Box(Modifier.fillMaxWidth().height(track).clip(RoundedCornerShape(2.dp)).background(Tsr.colors.track))
        Box(Modifier.offset(y = offset).size(3.dp, thumb).clip(RoundedCornerShape(2.dp)).background(Tsr.colors.accent))
    }
}
