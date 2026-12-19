package com.philly.tsrustiptv.tv.ui.streaming.look

import com.philly.tsrustiptv.tv.ui.streaming.looks.AppleTvPlusLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.CrunchyrollLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.DiscoveryPlusLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.DisneyPlusLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.HboMaxLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.HuluLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.NetflixLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.ParamountPlusLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.PeacockLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.PrimeVideoLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.ShowtimeLook
import com.philly.tsrustiptv.tv.ui.streaming.looks.ViaplayLook

/** The twelve service looks. Each one lives in its own file under `looks/`. */
object Looks {
    /** The twelve, in ServiceId order (LooksTest checks the order against ServiceId.IDS). */
    val all: List<LookSpec> = listOf(
        NetflixLook,
        DisneyPlusLook,
        AppleTvPlusLook,
        PrimeVideoLook,
        HboMaxLook,
        HuluLook,
        ParamountPlusLook,
        PeacockLook,
        ShowtimeLook,
        DiscoveryPlusLook,
        CrunchyrollLook,
        ViaplayLook,
    )

    val ids: List<String> = all.map { it.id }

    private val byId: Map<String, LookSpec> = all.associateBy { it.id }

    /** The look of a service id; null for null or an id that is not a service. */
    fun get(id: String?): LookSpec? = if (id == null) null else byId[id]
}
