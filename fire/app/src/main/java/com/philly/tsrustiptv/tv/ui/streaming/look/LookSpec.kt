package com.philly.tsrustiptv.tv.ui.streaming.look

// A service look as plain data. Nothing here imports Android or Compose, so the
// contrast and data tests read every look on the JVM. LookScope.kt turns it into
// Compose values.

/** Colours as 0xAARRGGBB. The first nineteen fields become the screen's TsrColors one for one. */
data class LookPalette(
    val bg: Long,
    val surface: Long,
    val surface2: Long,
    val surface3: Long,
    val selected: Long,
    val edge: Long,
    val fg: Long,
    val fgMuted: Long,
    val fgSubtle: Long,
    /** Focus ring, focused button fill, progress bars: the service colour, toned to read 3:1. */
    val accent: Long,
    /** Text and icons on an accent fill. */
    val accentFg: Long,
    /** The accent as text on bg and surfaces (a lighter tone than a brand red, for example). */
    val accentText: Long,
    val danger: Long = 0xFFFF7A7A,
    val success: Long = 0xFF4FD49B,
    val live: Long = 0xFFD92D3A,
    val scrim: Long,
    val plate: Long = 0xFFEEF1F5,
    val onImage: Long = 0xFFF4F6FA,
    val onImageMuted: Long = 0xFFC5CCD8,
    /** The dark band drawn just inside the focus ring, over the art. Required: focus is always visible. */
    val band: Long,
    /** Halo colour of a focused card; null uses accent. */
    val glow: Long? = null,
    /** The wall tile: fill and the wordmark on it (tile ink must read 4.5:1 on brand). */
    val brand: Long,
    val brandInk: Long,
    /** The wordmark's coloured parts on the page. */
    val mark: Long,
    /** Brand gradient stops, for marks and thin rules only (Viaplay's dot, Peacock's spectrum). */
    val gradient: List<Long> = emptyList(),
)

/** One static font file of a bundled face. `res` is an R.font id. */
data class FaceFile(val res: Int, val weight: Int)

/** A bundled display face (contract C section 7). */
data class FaceSpec(val name: String, val files: List<FaceFile>)

data class LookType(
    /** Titles and headings; null keeps the system face. Body text always stays in the system face. */
    val face: FaceSpec?,
    val displaySp: Float = 32f,
    val headlineSp: Float = 24f,
    val titleSp: Float = 18f,
    val displayWeight: Int = 700,
    val titleWeight: Int = 600,
    /** Headings and buttons in capitals (Showtime, Crunchyroll's banner). */
    val caps: Boolean = false,
    val trackingEm: Float = 0f,
    /** Rank numerals of a numbered top row; null uses `face`. */
    val numerals: FaceSpec? = null,
)

enum class CardKind { POSTER, WIDE }

data class LookShape(
    val cardRadiusDp: Float,
    /** 999 for pill buttons. */
    val buttonRadiusDp: Float,
    val cardKind: CardKind,
    val continueKind: CardKind,
    /** A hairline at rest (Disney+'s 10 % white); null for none. */
    val restBorder: Long? = null,
)

/** GROW: scale plus halo. GLOW: halo, no growth. OUTLINE: ring and band only. The ring is always drawn. */
enum class FocusKind { GROW, GLOW, OUTLINE }

/** ALWAYS: a title line under every card. FOCUSED: only the focused card shows it. */
enum class CaptionMode { ALWAYS, FOCUSED }

data class LookFocus(
    val kind: FocusKind,
    /** 1.0 to 1.08; ignored unless kind is GROW. */
    val scale: Float,
    /** 120 to 260. */
    val ms: Int,
    val caption: CaptionMode,
)

/** BILLBOARD: art bleeds to the right and top edges behind gradients. FRAMED: art inside a large rounded card. */
enum class FeaturedVariant { BILLBOARD, FRAMED }

/** `durationMs` at most 1200, counted from the first drawn frame. */
data class LookEntrance(val durationMs: Int)

/** MARK: palette.mark (brandInk on a tile). INK: fg (brandInk on a tile). GRADIENT: palette.gradient. */
enum class MarkTone { MARK, INK, GRADIENT }

data class WordmarkPath(val d: String, val tone: MarkTone)
data class WordmarkCircle(val cx: Float, val cy: Float, val r: Float, val tone: MarkTone)

/** Outlines in SVG path syntax, from the desktop's brand.tsx. */
data class WordmarkSpec(
    val viewBoxW: Float,
    val viewBoxH: Float,
    val paths: List<WordmarkPath>,
    val circles: List<WordmarkCircle> = emptyList(),
)

data class LookSpec(
    /** One of the twelve `ServiceId.id` strings. */
    val id: String,
    val palette: LookPalette,
    val type: LookType,
    val shape: LookShape,
    val focus: LookFocus,
    val featured: FeaturedVariant,
    val entrance: LookEntrance,
    val wordmark: WordmarkSpec,
)
