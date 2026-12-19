// The states of a service page other than its rails: still sorting its titles, nothing to show, a
// service with few titles, and a page whose rails may still grow.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.pluralStringResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.tv.material3.Text
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.widgets.EmptyState
import com.philly.tsrustiptv.tv.ui.widgets.Spinner

/** The look's wordmark at `height`, or nothing outside a look. */
@Composable
internal fun PageWordmark(height: androidx.compose.ui.unit.Dp, modifier: Modifier = Modifier) {
    val look = LocalServiceLook.current ?: return
    Wordmark(look.spec.wordmark, height, ink = look.wordmarkInk, mark = look.wordmarkMark, modifier = modifier, gradient = look.gradient)
}

/** No titles yet and a pass can still run: the wordmark, a spinner, one line of what is happening. */
@Composable
fun ServiceLoading(name: String, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(Modifier.widthIn(max = 480.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            PageWordmark(44.dp)
            Spacer(Modifier.height(30.dp))
            Spinner(size = 30.dp, text = stringResource(R.string.streaming_loading_title, name))
            Spacer(Modifier.height(10.dp))
            Text(
                stringResource(R.string.streaming_loading_text),
                style = Tsr.type.body, color = colors.fgSubtle, textAlign = TextAlign.Center, maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** No titles and nothing pending (all hidden, all removed, unknown id): EmptyState with "Back to Streaming". */
@Composable
fun ServiceEmpty(name: String, onBack: () -> Unit, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            PageWordmark(32.dp)
            Spacer(Modifier.height(26.dp))
            EmptyState(
                title = stringResource(R.string.streaming_empty_title),
                // An unknown service has no name to put in the sentence.
                message = if (name.isEmpty()) "" else stringResource(R.string.streaming_empty_text, name),
                icon = R.drawable.ic_streaming,
                actionLabel = stringResource(R.string.streaming_empty_action),
                onAction = onBack,
            )
        }
    }
}

/** FEW: under the featured title, one rail per kind with every title, and this line. */
@Composable
fun FewTitlesNote(name: String, count: Int, modifier: Modifier = Modifier) {
    Text(
        pluralStringResource(R.plurals.streaming_few_note, count, count, name),
        modifier = modifier,
        style = Tsr.type.body,
        color = Tsr.colors.fgMuted,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
    )
}

/** READY with partial = true: a slim line under the wordmark. */
@Composable
fun MoreComingNote(modifier: Modifier = Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.Start) {
        Spinner(size = 12.dp)
        Spacer(Modifier.width(8.dp))
        Text(stringResource(R.string.streaming_more_coming), style = Tsr.type.caption, color = Tsr.colors.fgMuted, maxLines = 1)
    }
}
