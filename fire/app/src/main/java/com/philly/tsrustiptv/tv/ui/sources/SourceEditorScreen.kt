// Source editor (sources area; a port of the Roku SourceEditorScreen): add or edit a source with
// the remote.
//
// Steps: "type" (the picker, new sources only), "fields" (a row per field, typed on the keyboard
// dialog, and the Test and save / Cancel buttons), "testing" (the sync runs; progress panel), "ok"
// and "failed" (its result). The source under test is saved before the sync, because the catalog
// syncs saved sources only; a failed sync puts the store back (`Sources.saveAndSync`) unless the
// person picks "Save anyway". Back while testing leaves the sync running and keeps the source.
//
// Closes with `SourceSaved(sourceId)` when a source was saved, else with nothing.
package com.philly.tsrustiptv.tv.ui.sources

import android.content.Context
import androidx.compose.foundation.background
import androidx.compose.foundation.focusable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusProperties
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.EmptyValue
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.SaveResult
import com.philly.tsrustiptv.core.SmartInput
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.SourceField
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.XtreamLink
import com.philly.tsrustiptv.core.newSource
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Hint
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.LocalScreenActive
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.ScreenHints
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.isBackKey
import com.philly.tsrustiptv.tv.ui.isFwdKey
import com.philly.tsrustiptv.tv.ui.isPlayKey
import com.philly.tsrustiptv.tv.ui.isRepeat
import com.philly.tsrustiptv.tv.ui.isRewKey
import com.philly.tsrustiptv.tv.ui.onKeys
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private const val SAVE = "+save"

/**
 * The editor's state and what its buttons do. The sync runs on the app's scope, so it finishes
 * (and says how it went) after the screen is left.
 */
private class EditorModel(private val app: App, private val nav: Navigator, private val context: Context, sourceId: String?) {
    var step by mutableStateOf("type")
    var type by mutableStateOf("")
    val values = mutableStateMapOf<String, String>()
    val errors = mutableStateMapOf<String, String>()

    /** The source being edited, null for a new one. */
    var original: Source? = null
        private set

    /** True when the source to edit is gone: the screen says so and closes. */
    val missing: Boolean

    /** The field (or SAVE) that should take focus next, once the screen is on top again. */
    var focusNext by mutableStateOf<String?>(null)

    /** The source under test or just saved. */
    var pending by mutableStateOf<Source?>(null)
        private set
    var resultText by mutableStateOf("")
        private set
    var canSaveAnyway by mutableStateOf(false)
        private set

    /** Set when the screen went away while the sync ran. */
    var leaving = false

    private var initial = emptyMap<String, String>()
    private var fromPicker = false
    private var draftId = ""
    private var failField = ""

    init {
        val source = sourceId?.let { app.store.source(it) }
        missing = sourceId != null && source == null
        if (source != null) {
            original = source
            type = source.type
            for (f in Sources.fields(type)) values[f.id] = Sources.fieldValue(source, f.id)
            initial = values.toMap()
            step = "fields"
        } else {
            fromPicker = true
        }
    }

    val fields: List<SourceField> get() = Sources.fields(type)

    // ---- type picker ----

    fun pickType(t: String) {
        if (t != type || values.isEmpty()) startType(t)
        step = "fields"
    }

    private fun startType(t: String) {
        type = t
        values.clear()
        for (f in Sources.fields(t)) values[f.id] = ""
        initial = values.toMap()
        errors.clear()
    }

    // ---- fields ----

    fun edit(field: SourceField) {
        nav.keyboard(
            title = sourcesText(context, "field.${field.id}"),
            message = sourcesText(context, "fieldHint.${field.id}"),
            text = Sources.keyboardStart(field.id, values[field.id] ?: ""),
            secure = field.secure,
        ) { typed -> onTyped(field.id, typed) }
    }

    /** A value typed on the keyboard. Never logged. */
    private fun onTyped(id: String, typed: String) {
        when (val smart = Sources.smartInput(type, id, typed)) {
            is SmartInput.Xtream -> if (type == "xtream") {
                fill(smart.link)
                nav.toast(context.getString(R.string.sources_editor_filled_from_link), ToastKind.Success)
                focusNext = "name"
            } else {
                values[id] = Sources.clean(typed)
                errors.remove(id)
                nav.confirm(
                    title = context.getString(R.string.sources_editor_xtream_link_title),
                    message = context.getString(R.string.sources_editor_xtream_link_body),
                    confirmLabel = context.getString(R.string.sources_editor_xtream_link_yes),
                    cancelLabel = context.getString(R.string.sources_editor_xtream_link_no),
                ) { yes -> if (yes) switchToXtream(smart.link) else focusAfter(id) }
            }
            is SmartInput.Value -> {
                values[id] = smart.value
                errors.remove(id)
                focusAfter(id)
            }
        }
    }

    private fun fill(link: XtreamLink) {
        values["server"] = link.server
        values["username"] = link.username
        values["password"] = link.password
        for (k in listOf("server", "username", "password")) errors.remove(k)
    }

    /** A playlist address that is an Xtream link: the same source as an Xtream account. */
    private fun switchToXtream(link: XtreamLink) {
        val name = values["name"] ?: ""
        startType("xtream")
        fill(link)
        values["name"] = name
        focusNext = "name"
    }

    /** On to the next field, or to Test and save after the last. */
    private fun focusAfter(id: String) {
        val ids = fields.map { it.id }
        focusNext = ids.getOrNull(ids.indexOf(id) + 1) ?: SAVE
    }

    /** True when a field differs from how the screen opened. */
    private fun isDirty(): Boolean = values.any { (k, v) -> v != (initial[k] ?: "") }

    // ---- save ----

    fun save() {
        if (step != "fields") return
        val r = Sources.validate(type, values)
        errors.clear()
        if (!r.ok) {
            errors.putAll(r.errors)
            focusNext = fields.firstOrNull { it.id in r.errors }?.id
            return
        }
        val old = original
        val base = when {
            old != null && old.type == type -> old
            // A playlist switched to Xtream: the same id, none of the playlist's fields.
            old != null -> newSource(type).copy(id = old.id)
            else -> newSource(type).let { fresh ->
                if (draftId.isEmpty()) draftId = fresh.id
                fresh.copy(id = draftId)
            }
        }
        val source = Sources.applyValues(base, r.values)
        pending = source

        if (old != null && !Sources.needsSync(old, source)) {
            if (app.store.saveSource(source)) saved(source) else showResult(false, fullText(context), false)
            return
        }
        step = "testing"
        app.scope.launch {
            when (val out = Sources.saveAndSync(app.store, app.catalog, source, old) { leaving }) {
                SaveResult.Full -> showResult(false, fullText(context), false)
                is SaveResult.Ok ->
                    if (leaving) {
                        nav.toast(context.getString(R.string.sources_editor_ok, source.name), ToastKind.Success)
                    } else {
                        showResult(true, countsText(context, out.counts), false)
                    }
                is SaveResult.Failed -> {
                    val text = fixText(context, source, out.code)
                    if (leaving) {
                        // Stopped by Clear cache or Reset: the source is refreshed again or gone.
                        if (out.code != ErrorCode.CANCELLED && app.store.source(source.id) != null) {
                            nav.toast(context.getString(R.string.sources_editor_failed, source.name) + ". " + text, ToastKind.Error)
                        }
                    } else {
                        failField = Sources.fieldForError(source.type, out.code)
                        // A type this app can't load yet can still be kept for later.
                        showResult(false, text, out.code != ErrorCode.CANCELLED)
                    }
                }
            }
        }
    }

    private fun showResult(success: Boolean, text: String, anyway: Boolean) {
        resultText = text
        canSaveAnyway = anyway
        step = if (success) "ok" else "failed"
    }

    private fun saved(source: Source) {
        nav.toast(context.getString(R.string.sources_editor_saved, source.name), ToastKind.Success)
        nav.close(SourceSaved(source.id))
    }

    fun done() {
        nav.close(pending?.let { SourceSaved(it.id) })
    }

    fun fix() {
        step = "fields"
        if (failField.isNotEmpty()) focusNext = failField
    }

    fun saveAnyway() {
        val source = pending ?: return
        if (app.store.saveSource(source)) saved(source) else nav.toast(fullText(context), ToastKind.Error)
    }

    // ---- back ----

    /** Back from the fields asks first when something was typed; a new source goes back to the picker. */
    fun back() {
        when (step) {
            "testing" -> {
                val source = pending ?: return
                leaving = true
                nav.toast(context.getString(R.string.sources_editor_keep_running, source.name))
                nav.close(SourceSaved(source.id))
            }
            "ok" -> done()
            "failed" -> fix()
            "fields" -> when {
                isDirty() -> nav.confirm(
                    title = context.getString(R.string.sources_editor_discard_title),
                    message = context.getString(R.string.sources_editor_discard_body),
                    confirmLabel = context.getString(R.string.sources_editor_discard),
                    cancelLabel = context.getString(R.string.sources_editor_keep_editing),
                    danger = true,
                ) { yes -> if (yes) nav.close() }
                fromPicker -> step = "type"
                else -> nav.close()
            }
            else -> nav.close()
        }
    }
}

@Composable
fun SourceEditorScreen(sourceId: String?) {
    val app = App.get()
    val nav = LocalNav.current
    val context = LocalContext.current.applicationContext
    val active = LocalScreenActive.current
    val colors = Tsr.colors
    val model = remember { EditorModel(app, nav, context, sourceId) }
    val focus = remember { HashMap<String, FocusRequester>() }
    val holder = remember { FocusRequester() }

    fun requestFocus(requester: FocusRequester?) {
        try {
            requester?.requestFocus()
        } catch (e: IllegalStateException) {
            // Not on screen (any more): focus stays where it is.
        }
    }

    LaunchedEffect(Unit) {
        if (model.missing) {
            nav.toast(errorText(context, ErrorCode.NOT_FOUND), ToastKind.Error)
            nav.close()
        }
    }
    DisposableEffect(Unit) {
        onDispose { if (model.step == "testing") model.leaving = true }
    }

    // Moves that wait for the keyboard or a dialog to close: to the next field, to the one to fix.
    LaunchedEffect(model.focusNext, active, model.step) {
        val next = model.focusNext
        if (next != null && active && model.step == "fields") {
            delay(120)
            requestFocus(focus[next])
            model.focusNext = null
        }
    }
    // While the sync runs nothing can be chosen: the panel holds focus, so Back still gets here.
    LaunchedEffect(model.step) {
        if (model.step == "testing") {
            delay(50)
            requestFocus(holder)
        }
    }

    val ok = stringResource(R.string.hint_ok)
    val back = stringResource(R.string.hint_back)
    when (model.step) {
        "type" -> ScreenHints(Hint(ok, stringResource(R.string.sources_hint_choose)), Hint(back, stringResource(R.string.common_cancel)))
        "fields" -> ScreenHints(
            Hint(ok, stringResource(R.string.sources_hint_type)),
            Hint(stringResource(R.string.hint_play), stringResource(R.string.sources_editor_save)),
            Hint(back, stringResource(R.string.common_cancel)),
        )
        "testing" -> ScreenHints(Hint(back, stringResource(R.string.sources_hint_leave)))
        "ok" -> ScreenHints(Hint(ok, stringResource(R.string.sources_editor_done)))
        else -> ScreenHints(Hint(ok, stringResource(R.string.hint_select)), Hint(back, stringResource(R.string.sources_editor_fix)))
    }

    val original = model.original
    Column(
        Modifier
            .fillMaxSize()
            .onKeys { key ->
                when {
                    key.isBackKey -> {
                        if (!key.isRepeat) model.back()
                        true
                    }
                    model.step != "fields" -> false
                    key.isPlayKey -> {
                        if (!key.isRepeat) model.save()
                        true
                    }
                    key.isRewKey -> {
                        requestFocus(focus[model.fields.first().id])
                        true
                    }
                    key.isFwdKey -> {
                        requestFocus(focus[SAVE])
                        true
                    }
                    else -> false
                }
            }
            .padding(start = Tsr.layout.safeX, top = Tsr.layout.safeY, end = Tsr.layout.safeX),
    ) {
        Text(
            if (original != null) stringResource(R.string.sources_editor_title_edit, original.name) else stringResource(R.string.sources_editor_title_new),
            style = Tsr.type.headline, color = colors.fg, maxLines = 1,
        )
        Text(
            if (model.step == "type") stringResource(R.string.sources_editor_pick_type) else typeLabel(context, model.type),
            style = Tsr.type.body, color = colors.fgMuted,
        )
        Spacer(Modifier.height(14.dp))

        when (model.step) {
            "type" -> TypePicker(current = model.type, onPick = model::pickType, onPhone = { nav.replace(Route.PhoneAdd) })
            "fields" -> key(model.type) {
                Row {
                    Column(Modifier.width(540.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        val check = remember(model.values.toMap()) { Sources.validate(model.type, model.values) }
                        model.fields.forEachIndexed { i, field ->
                            val requester = remember(field.id) { FocusRequester() }.also { focus[field.id] = it }
                            val value = model.values[field.id] ?: ""
                            val suggested = if (field.id == "name" && value.isEmpty()) {
                                Sources.suggestName(model.values[Sources.addressField(model.type)] ?: "")
                            } else {
                                ""
                            }
                            val shown = when {
                                value.isNotEmpty() -> Sources.fieldDisplay(field, value)
                                suggested.isNotEmpty() -> suggested
                                else -> stringResource(
                                    when (Sources.emptyValue(field)) {
                                        EmptyValue.AUTO -> R.string.sources_value_auto
                                        EmptyValue.OPTIONAL -> R.string.sources_value_optional
                                        EmptyValue.REQUIRED -> R.string.sources_value_required
                                    },
                                )
                            }
                            FieldRow(
                                label = sourcesText(context, "field.${field.id}"),
                                value = shown,
                                placeholder = value.isEmpty(),
                                hint = sourcesText(context, "fieldHint.${field.id}"),
                                error = model.errors[field.id]?.let { sourcesText(context, "err.$it") } ?: "",
                                warning = check.warnings[field.id]?.let { sourcesText(context, "warn.$it") } ?: "",
                                onClick = { model.edit(field) },
                                modifier = Modifier.defaultFocus(i == 0).focusRequester(requester),
                            )
                        }
                        Spacer(Modifier.height(6.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            val saveFocus = remember { FocusRequester() }.also { focus[SAVE] = it }
                            ActionButton(
                                stringResource(R.string.sources_editor_save), model::save,
                                Modifier.widthIn(min = 150.dp).focusRequester(saveFocus), icon = R.drawable.ic_check, primary = true,
                            )
                            ActionButton(stringResource(R.string.sources_editor_cancel), model::back, Modifier.widthIn(min = 100.dp))
                        }
                        if (model.errors.isNotEmpty()) {
                            Spacer(Modifier.height(4.dp))
                            Text(stringResource(R.string.sources_editor_check_fields), style = Tsr.type.body, color = colors.danger)
                        }
                    }
                    Spacer(Modifier.width(32.dp))
                    // What this type is, and a tip.
                    Column(Modifier.weight(1f).clip(RoundedCornerShape(Tsr.layout.sheet)).background(colors.surface).padding(18.dp)) {
                        IconTile(typeIcon(model.type), active = true, size = 44.dp)
                        Spacer(Modifier.height(12.dp))
                        Text(typeLabel(context, model.type), style = Tsr.type.title, fontWeight = FontWeight.SemiBold, color = colors.fg)
                        Spacer(Modifier.height(4.dp))
                        Text(sourcesText(context, "typeHint.${model.type}"), style = Tsr.type.body, color = colors.fgMuted)
                        Spacer(Modifier.height(14.dp))
                        Text(
                            stringResource(if (original != null) R.string.sources_editor_tip_edit else R.string.sources_editor_tip_new),
                            style = Tsr.type.caption, color = colors.fgSubtle,
                        )
                    }
                }
            }
            else -> {
                val name = model.pending?.name ?: ""
                val progress by app.catalog.syncProgress.collectAsState()
                val mine = progress?.takeIf { it.sourceId == model.pending?.id && it.active }
                Box(Modifier.fillMaxSize().padding(bottom = 70.dp), contentAlignment = Alignment.Center) {
                    val panel = Modifier.size(540.dp, 230.dp)
                    when (model.step) {
                        "testing" -> StatusPanel(
                            busy = true, icon = R.drawable.ic_check, iconColor = colors.success,
                            title = stringResource(R.string.sources_editor_testing, name),
                            text = progressText(context, mine),
                            progress = Sources.progressFraction(mine).toFloat(),
                            note = stringResource(R.string.sources_editor_testing_hint),
                            modifier = panel.focusRequester(holder).focusable(),
                        ) {}
                        "ok" -> StatusPanel(
                            busy = false, icon = R.drawable.ic_check, iconColor = colors.success,
                            title = stringResource(R.string.sources_editor_ok, name),
                            text = model.resultText, progress = -1f, note = "", modifier = panel,
                        ) {
                            ActionButton(stringResource(R.string.sources_editor_done), model::done, Modifier.defaultFocus(), icon = R.drawable.ic_check, primary = true)
                        }
                        else -> StatusPanel(
                            busy = false, icon = R.drawable.ic_alert, iconColor = colors.danger,
                            title = stringResource(R.string.sources_editor_failed, name),
                            text = model.resultText, progress = -1f, note = "", modifier = panel,
                        ) {
                            ActionButton(stringResource(R.string.sources_editor_fix), model::fix, Modifier.defaultFocus(), icon = R.drawable.ic_sources_keyboard, primary = true)
                            if (model.canSaveAnyway) ActionButton(stringResource(R.string.sources_editor_save_anyway), model::saveAnyway)
                        }
                    }
                }
            }
        }
    }
}

/**
 * The three types side by side (they fill the row, so the cards line up with the screen's edges),
 * and the way over to Add from phone under them, as wide as the row.
 */
@Composable
private fun TypePicker(current: String, onPick: (String) -> Unit, onPhone: () -> Unit) {
    val context = LocalContext.current
    val types = Sources.addableTypes
    val cards = remember { types.map { FocusRequester() } }
    var last by remember { mutableIntStateOf(types.indexOf(current).coerceAtLeast(0)) }
    Column(Modifier.padding(top = 6.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(24.dp)) {
            types.forEachIndexed { i, type ->
                ChoiceCard(
                    title = typeLabel(context, type),
                    text = sourcesText(context, "typeHint.$type"),
                    icon = typeIcon(type),
                    onClick = { onPick(type) },
                    modifier = Modifier.weight(1f).height(176.dp).defaultFocus(i == last).focusRequester(cards[i]),
                    onFocus = { if (it) last = i },
                )
            }
        }
        Spacer(Modifier.height(24.dp))
        // Up goes back to the card it came from.
        ChoiceCard(
            title = stringResource(R.string.sources_add_phone),
            text = stringResource(R.string.sources_add_phone_hint),
            icon = R.drawable.ic_sources_phone,
            onClick = onPhone,
            modifier = Modifier.fillMaxWidth().height(64.dp).focusProperties { up = cards[last] },
            badge = stringResource(R.string.sources_welcome_recommended),
            compact = true,
        )
    }
}
