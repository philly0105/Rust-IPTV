// Add from phone: the address and QR code of the web form the TV serves while this is open (sources area). Placeholder: the area replaces this body and keeps the
// function's name and parameters, which the shell's router calls.
package com.philly.tsrustiptv.tv.ui.sources

import androidx.compose.runtime.Composable
import androidx.compose.ui.res.stringResource
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.PlaceholderScreen

@Composable
fun PhoneAddScreen() {
    PlaceholderScreen(stringResource(R.string.screen_phone_add))
}
