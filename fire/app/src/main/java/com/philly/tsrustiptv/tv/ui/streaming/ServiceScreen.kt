// Stub by FND, filled by SVC: the service's name in its look, so routes, the look hand-off and Back can be tried before SVC lands.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.tv.material3.Text
import com.philly.tsrustiptv.core.ServiceId
import com.philly.tsrustiptv.tv.ui.Route
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook

@Composable
fun ServiceScreen(route: Route.Service) {
    val name = ServiceId.parse(route.serviceId)?.brand.orEmpty()
    val look = LocalServiceLook.current
    Box(Modifier.fillMaxSize().padding(start = Tsr.layout.safeX, top = Tsr.layout.safeY)) {
        Text(name, style = look?.display() ?: Tsr.type.display, color = Tsr.colors.fg)
    }
}
