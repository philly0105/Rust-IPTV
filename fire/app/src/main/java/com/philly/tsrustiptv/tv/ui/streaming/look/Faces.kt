package com.philly.tsrustiptv.tv.ui.streaming.look

import com.philly.tsrustiptv.tv.R

/**
 * The display faces bundled for the service looks: TrueType files in
 * res/font, one per weight. Each was cut from its family's open-licensed
 * release as a static instance at that weight (never a synthesised bold, so
 * a look must ask for a weight listed here) and subset to Latin to keep the
 * APK small. The licence texts in assets/licenses/fonts name each family's
 * upstream and its authors.
 */
object Faces {
    val HankenGrotesk: FaceSpec = FaceSpec(
        "Hanken Grotesk",
        listOf(
            FaceFile(R.font.svc_hanken_grotesk_600, 600),
            FaceFile(R.font.svc_hanken_grotesk_800, 800),
        ),
    )

    /** Capitals only: used for rank numerals, not running titles. */
    val BebasNeue: FaceSpec = FaceSpec(
        "Bebas Neue",
        listOf(FaceFile(R.font.svc_bebas_neue_400, 400)),
    )

    val NunitoSans: FaceSpec = FaceSpec(
        "Nunito Sans",
        listOf(
            FaceFile(R.font.svc_nunito_sans_600, 600),
            FaceFile(R.font.svc_nunito_sans_800, 800),
        ),
    )

    val Inter: FaceSpec = FaceSpec(
        "Inter",
        listOf(
            FaceFile(R.font.svc_inter_600, 600),
            FaceFile(R.font.svc_inter_700, 700),
        ),
    )

    val SourceSans3: FaceSpec = FaceSpec(
        "Source Sans 3",
        listOf(
            FaceFile(R.font.svc_source_sans_3_600, 600),
            FaceFile(R.font.svc_source_sans_3_800, 800),
        ),
    )

    val Outfit: FaceSpec = FaceSpec(
        "Outfit",
        listOf(
            FaceFile(R.font.svc_outfit_600, 600),
            FaceFile(R.font.svc_outfit_800, 800),
        ),
    )

    val AlbertSans: FaceSpec = FaceSpec(
        "Albert Sans",
        listOf(
            FaceFile(R.font.svc_albert_sans_600, 600),
            FaceFile(R.font.svc_albert_sans_800, 800),
        ),
    )

    val PlusJakartaSans: FaceSpec = FaceSpec(
        "Plus Jakarta Sans",
        listOf(
            FaceFile(R.font.svc_plus_jakarta_sans_600, 600),
            FaceFile(R.font.svc_plus_jakarta_sans_800, 800),
        ),
    )

    val DmSans: FaceSpec = FaceSpec(
        "DM Sans",
        listOf(
            FaceFile(R.font.svc_dm_sans_600, 600),
            FaceFile(R.font.svc_dm_sans_800, 800),
        ),
    )

    val Montserrat: FaceSpec = FaceSpec(
        "Montserrat",
        listOf(
            FaceFile(R.font.svc_montserrat_600, 600),
            FaceFile(R.font.svc_montserrat_800, 800),
        ),
    )

    val Manrope: FaceSpec = FaceSpec(
        "Manrope",
        listOf(
            FaceFile(R.font.svc_manrope_600, 600),
            FaceFile(R.font.svc_manrope_800, 800),
        ),
    )

    /** Lato's heavy pair: 700 for titles, 900 for display. */
    val Lato: FaceSpec = FaceSpec(
        "Lato",
        listOf(
            FaceFile(R.font.svc_lato_700, 700),
            FaceFile(R.font.svc_lato_900, 900),
        ),
    )

    val Figtree: FaceSpec = FaceSpec(
        "Figtree",
        listOf(
            FaceFile(R.font.svc_figtree_600, 600),
            FaceFile(R.font.svc_figtree_800, 800),
        ),
    )

    val all: List<FaceSpec> = listOf(
        HankenGrotesk, BebasNeue, NunitoSans, Inter, SourceSans3, Outfit, AlbertSans,
        PlusJakartaSans, DmSans, Montserrat, Manrope, Lato, Figtree,
    )
}
