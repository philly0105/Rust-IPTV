// Words for what `:core` answers in codes: error sentences, PIN errors, day names, sync stages.
// Each takes a Context so it works in callbacks too (`LocalContext.current` in a composable).
//
//     nav.toast(errorText(context, outcome.code), ToastKind.Error)
package com.philly.tsrustiptv.tv.ui

import android.content.Context
import com.philly.tsrustiptv.core.DayLabel
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Outcome
import com.philly.tsrustiptv.core.PinError
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.dayLabel
import com.philly.tsrustiptv.core.positionText
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R

/** What an error code means and what to do, one or two short sentences. */
fun errorText(context: Context, code: ErrorCode): String = context.getString(
    when (code) {
        ErrorCode.NETWORK -> R.string.error_network
        ErrorCode.AUTH -> R.string.error_auth
        ErrorCode.EXPIRED -> R.string.error_expired
        ErrorCode.NOT_FOUND -> R.string.error_not_found
        ErrorCode.FORMAT -> R.string.error_format
        ErrorCode.UNSUPPORTED -> R.string.error_unsupported
        ErrorCode.PARSE -> R.string.error_parse
        ErrorCode.STORAGE -> R.string.error_storage
        ErrorCode.LIMIT -> R.string.error_limit
        ErrorCode.CANCELLED, ErrorCode.UNKNOWN -> R.string.error_unknown
    },
)

/** The sentence for a failed call. */
fun errorText(context: Context, error: Outcome.Err): String = errorText(context, error.code)

/** What to show after a wrong parental PIN (`Parental.pinError()`). */
fun pinErrorText(context: Context, error: PinError): String = when (error) {
    is PinError.LockedOut -> context.getString(R.string.par_locked_out, positionText(error.seconds))
    is PinError.TriesLeft ->
        if (error.count == 1) context.getString(R.string.par_wrong_pin_one) else context.getString(R.string.par_wrong_pin_left, error.count)
    PinError.Wrong -> context.getString(R.string.par_wrong_pin)
}

/** The message of the PIN dialog in front of a locked item (`name` "" for an unnamed one). */
fun unlockPromptText(context: Context, name: String): String {
    val first = if (name.isNotEmpty()) context.getString(R.string.par_unlock_named_text, name) else context.getString(R.string.par_unlock_text)
    return first + "\n" + context.getString(R.string.par_unlock_session)
}

/** "Today", "Tomorrow", "Yesterday" or "Mon 14 Dec" for the day of `sec` seen from `nowSec`. */
fun dayText(context: Context, sec: Long, nowSec: Long): String = when (val d = dayLabel(sec, nowSec)) {
    DayLabel.Today -> context.getString(R.string.day_today)
    DayLabel.Tomorrow -> context.getString(R.string.day_tomorrow)
    DayLabel.Yesterday -> context.getString(R.string.day_yesterday)
    is DayLabel.Date -> d.text
}

/**
 * What a sync that ended well is reported as. An Xtream sync looks at the categories only, and the
 * person's own Refresh (`refresh`) has the background index go through the titles after it, except
 * on the relay's source, whose titles are asked for as categories are opened.
 */
fun syncDoneText(app: App, source: Source, refresh: Boolean): String = app.getString(
    when {
        source.type != "xtream" -> R.string.sync_done
        refresh && !app.catalog.relaySearches(source.id) -> R.string.sync_done_titles
        else -> R.string.sync_done_categories
    },
    source.name,
)

/** A sync stage (`SyncProgress.stage`) for a progress line. */
fun syncStageText(context: Context, stage: String): String = context.getString(
    when (stage) {
        "live" -> R.string.sync_stage_live
        "movie" -> R.string.sync_stage_movie
        "series" -> R.string.sync_stage_series
        "index" -> R.string.sync_stage_index
        "done" -> R.string.sync_stage_done
        else -> R.string.sync_stage_connect
    },
)
