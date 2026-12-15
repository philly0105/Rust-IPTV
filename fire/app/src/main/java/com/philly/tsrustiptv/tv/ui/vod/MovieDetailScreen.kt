// A movie's page: details, play, resume, mark watched (vod area). Placeholder: it can play the
// movie and mark it watched. The area replaces this body and keeps the function's name and
// parameter.
package com.philly.tsrustiptv.tv.ui.vod

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.core.Kind
import com.philly.tsrustiptv.core.ref
import com.philly.tsrustiptv.tv.App
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.LocalNav
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen
import com.philly.tsrustiptv.tv.ui.PlayRequest
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.widgets.ActionButton
import com.philly.tsrustiptv.tv.ui.widgets.defaultFocus

@Composable
fun MovieDetailScreen(params: Route.MovieDetail) {
    val nav = LocalNav.current
    val store = App.get().store
    val movie = params.item
    PlaceholderScreen(
        stringResource(R.string.screen_movie_detail),
        detail = "sourceId = ${params.sourceId}, item = ${movie.id} ${movie.name}, groupName = ${params.groupName}, unlocked = ${params.unlocked}",
        focusFirst = false,
    ) {
        ActionButton(
            stringResource(R.string.hint_play),
            icon = R.drawable.ic_play,
            modifier = Modifier.defaultFocus(),
            onClick = {
                nav.play(
                    PlayRequest(
                        mode = "vod", sourceId = params.sourceId, item = movie, kind = Kind.MOVIE,
                        title = movie.name, subtitle = movie.year, groupName = params.groupName ?: "",
                    ),
                )
            },
        )
        ActionButton(
            stringResource(R.string.placeholder_watched),
            icon = R.drawable.ic_check,
            onClick = {
                val r = ref(params.sourceId, Kind.MOVIE, movie.id)
                store.setWatched(r, !store.isWatched(r))
            },
        )
    }
}
