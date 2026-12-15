// The parental PIN prompts (a port of the PIN steps of the Roku SettingsScreen.brs).
//
// Any screen, in front of something locked:
//
//     if (app.parental.needsPin(ref, groupName)) unlockWithPin(nav, context, channel.name) { play(channel) } else play(channel)
//
// Settings itself uses SettingsPinFlows: the PIN before a parental setting changes, and a new PIN
// typed twice.
package com.philly.tsrustiptv.tv.ui.settings

import android.content.Context
import com.philly.tsrustiptv.core.Parental
import com.philly.tsrustiptv.core.SettingsModel
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Navigator
import com.philly.tsrustiptv.tv.ui.ToastKind
import com.philly.tsrustiptv.tv.ui.pinErrorText
import com.philly.tsrustiptv.tv.ui.unlockPromptText

/**
 * Asks for the parental PIN and unlocks the session ([Parental.checkPin]); `onUnlocked` runs once
 * the PIN was right. A wrong PIN shows the tries left in the dialog; during the wait after too
 * many wrong PINs nothing is asked and a toast says how long is left. `name` is what is locked
 * ("" for an unnamed thing); `message` replaces the usual wording.
 */
fun unlockWithPin(nav: Navigator, context: Context, name: String = "", message: String? = null, onUnlocked: () -> Unit) {
    askPin(
        nav, context,
        title = context.getString(R.string.par_unlock_title),
        message = message ?: unlockPromptText(context, name),
        check = { App.get().parental.checkPin(it) },
        onRight = onUnlocked,
    )
}

/** One PIN dialog checked by `check`, with the wrong-PIN counter and wait of [Parental]. */
private fun askPin(nav: Navigator, context: Context, title: String, message: String, check: (String) -> Boolean, onRight: () -> Unit) {
    val parental = App.get().parental
    fun waitToast() = nav.toast(pinErrorText(context, parental.pinError()), ToastKind.Error)
    if (parental.retryAfter() > 0) {
        waitToast()
        return
    }
    nav.pin(title, message) { pin ->
        when {
            check(pin) -> {
                onRight()
                null
            }
            // That was one wrong PIN too many: the dialog closes and the wait starts.
            parental.retryAfter() > 0 -> {
                waitToast()
                null
            }
            else -> pinErrorText(context, parental.pinError())
        }
    }
}

/** The PIN steps of the Settings screen. One per visit: `authOk` ends when the screen goes. */
class SettingsPinFlows(private val nav: Navigator, private val context: Context, private val set: SettingsModel) {
    private val parental: Parental get() = App.get().parental

    /** The PIN was entered on this visit: further parental changes don't ask again. */
    var authOk = false

    /**
     * Runs an action that changes parental settings: straight away while controls are off,
     * unlocked, or the PIN was entered on this visit; else after the PIN (checked without
     * unlocking the session).
     */
    fun authorize(title: String, message: String, action: () -> Unit) {
        if (!parental.isEnabled() || parental.isUnlocked() || authOk) {
            action()
            return
        }
        askPin(nav, context, title, message, check = { parental.verifyPin(it) }) {
            authOk = true
            action()
        }
    }

    /** A new PIN, typed twice. `changing`: there was one before. */
    fun newPin(title: String, changing: Boolean, message: String = set.t("set.pinChoose") + "\n" + set.t("set.pinNoRecovery")) {
        nav.pin(title, message) { first ->
            val again = set.t("set.pinAgain") + if (Parental.isWeakPin(first)) "\n" + set.t("set.pinWeak") else ""
            nav.pin(set.t("set.pinAgainTitle"), again) { second ->
                if (second == first) {
                    parental.setPin(second)
                    authOk = true
                    nav.toast(set.t(if (changing) "set.pinChanged" else "set.pinSet"), ToastKind.Success)
                } else {
                    newPin(title, changing, set.t("set.pinMismatch"))
                }
                null
            }
            null
        }
    }
}
