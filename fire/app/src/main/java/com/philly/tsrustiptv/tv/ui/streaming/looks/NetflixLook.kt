// Stub by FND, filled by LOOKS-1: the default look with this service's id, tile colours, wordmark and card kinds.
package com.philly.tsrustiptv.tv.ui.streaming.looks

import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.DefaultLook
import com.philly.tsrustiptv.tv.ui.streaming.look.LookSpec
import com.philly.tsrustiptv.tv.ui.streaming.look.MarkTone
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkPath
import com.philly.tsrustiptv.tv.ui.streaming.look.WordmarkSpec

val NetflixLook: LookSpec = DefaultLook.copy(
    id = "netflix",
    palette = DefaultLook.palette.copy(brand = 0xFFE50914, brandInk = 0xFFFFFFFF),
    shape = DefaultLook.shape.copy(cardKind = CardKind.WIDE, continueKind = CardKind.WIDE),
    wordmark = WordmarkSpec(
        viewBoxW = 282.12f,
        viewBoxH = 85.99f,
        paths = listOf(
            WordmarkPath(
                "M16.80 85.99L0 85.99L0 0.05L17.68 0.05L25.59 41.21L25.59 0.05L42.19 0.05L42.19 85.99L25.39" +
                " 85.99L16.80 43.02L16.80 85.99Z" +
                "M86.30 85.99L50.80 85.99L50.80 0.05L85.18 0.05L85.18 16.65L68.29 16.65L68.29 33.40L84.50" +
                " 33.40L84.50 49.56L68.29 49.56L68.29 69.24L86.30 69.24L86.30 85.99Z" +
                "M117.53 85.99L100.34 85.99L100.34 16.55L90.13 16.55L90.13 0.05L127.73 0.05L127.73 16.55L117.53" +
                " 16.55L117.53 85.99Z" +
                "M150.80 85.99L133.52 85.99L133.52 0.05L167.89 0.05L167.89 16.80L150.80 16.80L150.80" +
                " 30.47L167.01 30.47L167.01 47.02L150.80 47.02L150.80 85.99Z" +
                "M209.27 85.99L174.41 85.99L174.41 0.05L191.60 0.05L191.60 71.34L209.27 71.34L209.27 85.99Z" +
                "M230.98 85.99L214.38 85.99L214.38 0.05L230.98 0.05L230.98 85.99Z" +
                "M253.75 85.99L236.32 85.99L245.55 40.43L238.23 0L255.02 0L259.47 29.54L263.42 0L280.27 0L272.94" +
                " 40.43L282.12 85.99L264.74 85.99L259.32 52.39L253.75 85.99Z",
                MarkTone.MARK,
            ),
        ),
    ),
)
