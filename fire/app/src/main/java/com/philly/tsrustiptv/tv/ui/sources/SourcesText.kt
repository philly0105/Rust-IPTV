// Words for the sources area: the keys `:core` answers (`Phrase`, field errors and warnings, the
// phone pages' text keys) to the strings of strings_sources.xml. The keys are the Roku channel's
// `src_strings` keys.
//
//     sourcesText(context, "type.xtream")                  // "Xtream Codes"
//     phraseText(context, Sources.updatedText(source, now)) // "Updated 5 min ago"
package com.philly.tsrustiptv.tv.ui.sources

import android.content.Context
import androidx.annotation.DrawableRes
import com.philly.tsrustiptv.core.Counts
import com.philly.tsrustiptv.core.ErrorCode
import com.philly.tsrustiptv.core.Phrase
import com.philly.tsrustiptv.core.Source
import com.philly.tsrustiptv.core.Sources
import com.philly.tsrustiptv.core.SyncProgress
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.errorText
import com.philly.tsrustiptv.tv.ui.syncStageText

/** What a screen of this area hands back through `nav.close` once a source was saved. */
data class SourceSaved(val sourceId: String)

/** The string for a key, 0 when there is none. */
private fun sourcesStringId(key: String): Int = when (key) {
    "app.name" -> R.string.app_name
    "type.m3u" -> R.string.sources_type_m3u
    "type.xtream" -> R.string.sources_type_xtream
    "type.stalker" -> R.string.sources_type_stalker
    "type.demo" -> R.string.sources_type_demo
    "typeHint.m3u" -> R.string.sources_type_hint_m3u
    "typeHint.xtream" -> R.string.sources_type_hint_xtream
    "typeHint.stalker" -> R.string.sources_type_hint_stalker
    "typeHint.demo" -> R.string.sources_type_hint_demo
    "field.name" -> R.string.sources_field_name
    "field.url" -> R.string.sources_field_url
    "field.epgUrl" -> R.string.sources_field_epg_url
    "field.userAgent" -> R.string.sources_field_user_agent
    "field.server" -> R.string.sources_field_server
    "field.username" -> R.string.sources_field_username
    "field.password" -> R.string.sources_field_password
    "field.portal" -> R.string.sources_field_portal
    "field.mac" -> R.string.sources_field_mac
    "fieldHint.name" -> R.string.sources_field_hint_name
    "fieldHint.url" -> R.string.sources_field_hint_url
    "fieldHint.epgUrl" -> R.string.sources_field_hint_epg_url
    "fieldHint.userAgent" -> R.string.sources_field_hint_user_agent
    "fieldHint.server" -> R.string.sources_field_hint_server
    "fieldHint.username" -> R.string.sources_field_hint_username
    "fieldHint.password" -> R.string.sources_field_hint_password
    "fieldHint.portal" -> R.string.sources_field_hint_portal
    "fieldHint.mac" -> R.string.sources_field_hint_mac
    "err.required" -> R.string.sources_err_required
    "err.urlSpaces" -> R.string.sources_err_url_spaces
    "err.urlInvalid" -> R.string.sources_err_url_invalid
    "err.urlScheme" -> R.string.sources_err_url_scheme
    "err.mac" -> R.string.sources_err_mac
    "err.nameLong" -> R.string.sources_err_name_long
    "err.tooLong" -> R.string.sources_err_too_long
    "err.headerValue" -> R.string.sources_err_header_value
    "warn.macOui" -> R.string.sources_warn_mac_oui
    "count.live1" -> R.string.sources_count_live_one
    "count.live" -> R.string.sources_count_live
    "count.movie1" -> R.string.sources_count_movie_one
    "count.movie" -> R.string.sources_count_movie
    "count.series1" -> R.string.sources_count_series_one
    "count.series" -> R.string.sources_count_series
    "count.none" -> R.string.sources_count_none
    "age.never" -> R.string.sources_age_never
    "age.categories" -> R.string.sources_age_categories
    "age.now" -> R.string.sources_age_now
    "age.min" -> R.string.sources_age_min
    "age.hours" -> R.string.sources_age_hours
    "age.yesterday" -> R.string.sources_age_yesterday
    "age.days" -> R.string.sources_age_days
    "acct.none" -> R.string.sources_acct_none
    "acct.status" -> R.string.sources_acct_status
    "acct.never" -> R.string.sources_acct_never
    "acct.expires" -> R.string.sources_acct_expires
    "acct.expiresSoon" -> R.string.sources_acct_expires_soon
    "acct.expiresToday" -> R.string.sources_acct_expires_today
    "acct.expired" -> R.string.sources_acct_expired
    "acct.connections" -> R.string.sources_acct_connections
    "progress.stage" -> R.string.sources_progress_stage
    "progress.count" -> R.string.sources_progress_count
    "progress.of" -> R.string.sources_progress_of
    "progress.done" -> R.string.sources_progress_done
    "fix.xtream.auth" -> R.string.sources_fix_xtream_auth
    "fix.stalker.auth" -> R.string.sources_fix_stalker_auth
    "fix.network" -> R.string.sources_fix_network
    "fix.m3u.notFound" -> R.string.sources_fix_m3u_not_found
    "fix.m3u.format" -> R.string.sources_fix_m3u_format
    "fix.stalker.format" -> R.string.sources_fix_stalker_format
    "fix.xtream.format" -> R.string.sources_fix_xtream_format
    "editor.checkFields" -> R.string.sources_editor_check_fields
    "web.title" -> R.string.sources_web_title
    "web.lead" -> R.string.sources_web_lead
    "web.type" -> R.string.sources_web_type
    "web.send" -> R.string.sources_web_send
    "web.optional" -> R.string.sources_web_optional
    "web.fix" -> R.string.sources_web_fix
    "web.sentTitle" -> R.string.sources_web_sent_title
    "web.sentLead" -> R.string.sources_web_sent_lead
    "web.another" -> R.string.sources_web_another
    "web.fixAgain" -> R.string.sources_web_fix_again
    "web.lost" -> R.string.sources_web_lost
    "web.goneTitle" -> R.string.sources_web_gone_title
    "web.goneLead" -> R.string.sources_web_gone_lead
    "web.privacy" -> R.string.sources_web_privacy
    "web.waiting" -> R.string.sources_web_waiting
    "web.noscript" -> R.string.sources_web_noscript
    else -> 0
}

/** The text for a key of the sources table with its values filled in; the key itself when unknown. */
fun sourcesText(context: Context, key: String, vararg args: String): String {
    val id = sourcesStringId(key)
    return when {
        id == 0 -> key
        args.isEmpty() -> context.getString(id)
        else -> context.getString(id, *args)
    }
}

fun phraseText(context: Context, phrase: Phrase): String = sourcesText(context, phrase.key, *phrase.args.toTypedArray())

/** "Xtream Codes" for a source type. */
fun typeLabel(context: Context, type: String): String = sourcesText(context, "type.$type")

/** The glyph of a source type. */
@DrawableRes
fun typeIcon(type: String): Int = when (type) {
    "xtream" -> R.drawable.ic_live
    "stalker" -> R.drawable.ic_guide
    "demo" -> R.drawable.ic_play
    else -> R.drawable.ic_sources
}

/** "1,204 channels · 3,400 movies · 210 series", or "Not loaded yet". */
fun countsText(context: Context, counts: Counts): String =
    Sources.countsText(counts).joinToString(" · ") { phraseText(context, it) }

/** A sync's progress as one line: "Live channels: 1,200 of 5,000", "Connecting…". */
fun progressText(context: Context, progress: SyncProgress?): String {
    val phrase = Sources.progressText(progress)
    val stage = syncStageText(context, phrase.args[0])
    return sourcesText(context, phrase.key, stage, *phrase.args.drop(1).toTypedArray())
}

/** What went wrong with a source and what to fix. */
fun fixText(context: Context, source: Source, code: ErrorCode): String =
    Sources.errorFor(source.type, code, Sources.sourceHost(source))?.let { phraseText(context, it) } ?: errorText(context, code)

/** What to say when the store refused a new source: it keeps no more than 20. */
fun fullText(context: Context): String = context.getString(R.string.sources_fix_full, Sources.maxSources)
