// Stub by FND, filled by SVC: the service's name and the row's title, so See all can be routed before SVC lands.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook

@Composable
fun ServiceGridScreen(route: Route.ServiceGrid) {
    val service = ServiceId.parse(route.serviceId)
    val look = LocalServiceLook.current
    val context = LocalContext.current
    Column(Modifier.fillMaxSize().padding(start = Tsr.layout.safeX, top = Tsr.layout.safeY)) {
        Text(service?.brand.orEmpty(), style = look?.headline() ?: Tsr.type.headline, color = Tsr.colors.fg)
        if (service != null) {
            Text(StreamingText.rowTitle(context, service, route.rowId), style = Tsr.type.title, color = Tsr.colors.fgMuted)
        }
    }
}
