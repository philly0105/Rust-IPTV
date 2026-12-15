// The source editor: `sourceId` to edit a source, null to start at the type picker (sources area). Placeholder: the area replaces this body and keeps the
// function's name and parameters, which the shell's router calls.
package com.philly.tsrustiptv.tv.ui.sources

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen

@Composable
fun SourceEditorScreen(sourceId: String?) {
    PlaceholderScreen(stringResource(R.string.screen_source_editor), detail = "sourceId = $sourceId")
}
