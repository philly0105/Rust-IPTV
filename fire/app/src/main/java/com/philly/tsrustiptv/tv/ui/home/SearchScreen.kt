// Search across the channels, movies and series of every source. `query` starts it filled in (home area). Placeholder: the area replaces this body and keeps the
// function's name and parameters, which the shell's router calls.
package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen

@Composable
fun SearchScreen(query: String) {
    PlaceholderScreen(stringResource(R.string.nav_search), detail = "query = \"$query\"")
}
