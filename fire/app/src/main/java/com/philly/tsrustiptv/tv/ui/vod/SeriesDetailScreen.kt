// A series' page: seasons, episodes, resume, Up next (vod area). Placeholder: the area replaces this body and keeps the
// function's name and parameters, which the shell's router calls.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen

@Composable
fun SeriesDetailScreen(params: Route.SeriesDetail) {
    PlaceholderScreen(stringResource(R.string.screen_series_detail), detail = "sourceId = ${params.sourceId}, item = ${params.item.id}, groupName = ${params.groupName}, unlocked = ${params.unlocked}")
}
