// Library: Favorites, My List, Continue watching, Recently watched (home area). Placeholder: the area replaces this body and keeps the
// function's name and parameters, which the shell's router calls.
package com.philly.tsrustiptv.tv.ui.home

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen

@Composable
fun LibraryScreen() {
    PlaceholderScreen(stringResource(R.string.nav_library))
}
