// The cards of a service page: a 2:3 poster, a 16:9 wide card, Disney+'s brand tile and the See
// all tile that ends a rail. Every one is focusable through focusRing and grows through focusLift,
// so its ring, band, halo, growth and timing are the look's (Tsr.look, built once by LookScope).
// The card's own corners, rest border, caption rule and faces come from ActiveLook; outside a look
// (never on these screens, but harmless) they fall back to the app's.
package com.philly.tsrustiptv.tv.ui.streaming

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.wrapContentWidth
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicText
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.tv.material3.Icon
import androidx.tv.material3.Text
import coil3.compose.AsyncImage
import com.philly.tsrustiptv.core.QualityBadge
import com.philly.tsrustiptv.core.ServiceFacet
import com.philly.tsrustiptv.core.StreamingTitle
import com.philly.tsrustiptv.tv.R
import com.philly.tsrustiptv.tv.ui.Tsr
import com.philly.tsrustiptv.tv.ui.streaming.look.ActiveLook
import com.philly.tsrustiptv.tv.ui.streaming.look.CaptionMode
import com.philly.tsrustiptv.tv.ui.streaming.look.CardKind
import com.philly.tsrustiptv.tv.ui.streaming.look.LocalServiceLook
import com.philly.tsrustiptv.tv.ui.streaming.look.TextPart
import com.philly.tsrustiptv.tv.ui.streaming.look.cased
import com.philly.tsrustiptv.tv.ui.streaming.look.tracked
import com.philly.tsrustiptv.tv.ui.widgets.CellPicture
import com.philly.tsrustiptv.tv.ui.widgets.ProgressBar
import com.philly.tsrustiptv.tv.ui.widgets.TsrShape
import com.philly.tsrustiptv.tv.ui.widgets.focusLift
import com.philly.tsrustiptv.tv.ui.widgets.focusRing

object ServiceCardMetrics {
    val PosterW = 110.dp
    val PosterH = 165.dp
    val WideW = 196.dp
    val WideH = 110.dp
    val Gap = 14.dp

    /** The line under a card: a gap clear of the grown card, then one caption line. */
    val Caption = 24.dp

    /** A rail's title line. */
    val Header = 32.dp

    /** Room for a rank numeral before a numbered card. */
    val RankW = 44.dp

    /** Room for growth and halo in clipping rows (design.md, Widgets). */
    val Bleed = 12.dp

    fun width(kind: CardKind): Dp = if (kind == CardKind.WIDE) WideW else PosterW

    fun height(kind: CardKind): Dp = if (kind == CardKind.WIDE) WideH else PosterH
}

/** The poster inside a wide card: 2:3 at the card's height. */
private val WidePosterW = ServiceCardMetrics.WideH * 2 / 3

/** A card's frame: size, the look's focus, rest border and corners, and the face inside. */
@Composable
private fun CardFrame(
    width: Dp,
    height: Dp,
    focused: Boolean,
    onClick: () -> Unit,
    onMenu: (() -> Unit)?,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier,
    face: Color = Tsr.colors.surface2,
    content: @Composable BoxScope.() -> Unit,
) {
    val look = LocalServiceLook.current
    val shape = look?.cardShape ?: TsrShape
    val rest = look?.restBorder
    Box(
        modifier
            .size(width, height)
            .focusLift(focused)
            .focusRing(onClick = onClick, onMenu = onMenu, onFocus = onFocus)
            // The rest hairline gives way to the ring while focused.
            .then(if (rest != null && !focused) Modifier.border(1.dp, rest, shape) else Modifier)
            .clip(shape)
            .background(face),
        content = content,
    )
}

/** The caption under a card, shown always or only on focus as the look says; its room is kept either way. */
@Composable
private fun Caption(text: String, focused: Boolean, width: Dp, look: ActiveLook?) {
    val colors = Tsr.colors
    val show = text.isNotEmpty() && (look?.caption != CaptionMode.FOCUSED || focused)
    Column(Modifier.width(width).height(ServiceCardMetrics.Caption)) {
        Spacer(Modifier.height(7.dp))
        if (show) {
            Text(
                look.cased(TextPart.CAPTION, text),
                style = Tsr.type.caption,
                fontWeight = FontWeight.Medium,
                color = if (focused) colors.fg else colors.fgMuted,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** The padlock on the look's surface, as the app's own locked posters show it. */
@Composable
private fun LockedFace(modifier: Modifier = Modifier) {
    Box(modifier.background(Tsr.colors.surface2), contentAlignment = Alignment.Center) {
        Icon(painterResource(R.drawable.ic_lock), contentDescription = null, modifier = Modifier.size(28.dp), tint = Tsr.colors.fgSubtle)
    }
}

/** Dolby Vision or 4K in the top end corner, small, light on the dark scrim. */
@Composable
private fun BoxScope.Badge(badge: QualityBadge?) {
    if (badge == null) return
    val colors = Tsr.colors
    val label = stringResource(if (badge == QualityBadge.DOLBY_VISION) R.string.streaming_badge_dolby_vision else R.string.streaming_badge_uhd)
    Text(
        label,
        modifier = Modifier
            .align(Alignment.TopEnd)
            .padding(5.dp)
            .clip(RoundedCornerShape(4.dp))
            .background(colors.scrim)
            .padding(horizontal = 5.dp, vertical = 1.dp),
        style = Tsr.type.caption,
        fontWeight = FontWeight.Bold,
        color = colors.onImage,
        maxLines = 1,
    )
}

/** The resume bar along the bottom edge. */
@Composable
private fun BoxScope.Resume(progress: Float) {
    if (progress <= 0f) return
    ProgressBar(progress, Modifier.align(Alignment.BottomCenter).fillMaxWidth(), trackColor = Tsr.colors.scrim)
}

/** The rank of a numbered top row: a tall outlined numeral that the card overlaps at its end. */
@Composable
private fun Rank(rank: Int, height: Dp, look: ActiveLook?) {
    val colors = Tsr.colors
    val stroke = with(LocalDensity.current) { 1.5.dp.toPx() }
    Box(Modifier.width(ServiceCardMetrics.RankW).height(height), contentAlignment = Alignment.BottomEnd) {
        Text(
            rank.toString(),
            modifier = Modifier.wrapContentWidth(Alignment.End, unbounded = true).padding(end = 2.dp),
            style = TextStyle(
                fontFamily = look?.numerals,
                fontSize = (height.value * 0.58f).sp,
                lineHeight = (height.value * 0.62f).sp,
                // The nearest weight the numerals face ships: Bebas Neue has 400 only, and a Bold it
                // does not have would be thickened by Android, blurring the outline.
                fontWeight = look?.numeralsWeight ?: FontWeight.Bold,
                drawStyle = Stroke(width = stroke),
            ),
            color = look?.numeralColor ?: colors.fgMuted,
            maxLines = 1,
            softWrap = false,
        )
    }
}

/** What a card shows: the title of a title card or of a saved entry. */
private val RailCard.shown: StreamingTitle? get() = title ?: saved?.title

/** A card's title line: "Locked" for a locked title, else the name and, for a saved episode, its label. */
@Composable
private fun captionOf(card: RailCard): String {
    val title = card.shown ?: return ""
    if (title.locked) return stringResource(R.string.streaming_locked)
    val label = card.saved?.label.orEmpty()
    return if (label.isEmpty()) title.name else "${title.name}  $label"
}

/** 2:3 poster; the locked face when locked; resume bar from `card.saved`. Focus from Tsr.look and ActiveLook. */
@Composable
fun ServicePosterCard(
    card: RailCard,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    rank: Int? = null,
) {
    val look = LocalServiceLook.current
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val title = card.shown
    val locked = title?.locked == true
    Row {
        if (rank != null) Rank(rank, ServiceCardMetrics.PosterH, look)
        Column(Modifier.width(ServiceCardMetrics.PosterW)) {
            CardFrame(
                ServiceCardMetrics.PosterW, ServiceCardMetrics.PosterH, focused,
                onClick = onClick, onMenu = onMenu,
                onFocus = {
                    focused = it
                    onFocus(it)
                },
                modifier = modifier,
            ) {
                if (locked || title == null) {
                    LockedFace(Modifier.fillMaxSize())
                } else {
                    // The name stands in until the poster loads, and stays when there is none.
                    Text(
                        look.cased(TextPart.CAPTION, title.name), Modifier.align(Alignment.Center).padding(8.dp),
                        style = Tsr.type.caption, fontWeight = FontWeight.Medium,
                        color = colors.fgSubtle, textAlign = TextAlign.Center, maxLines = 4, overflow = TextOverflow.Ellipsis,
                    )
                    if (title.poster.isNotEmpty()) {
                        AsyncImage(model = CellPicture(title.poster), contentDescription = null, modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
                    }
                    Badge(title.badge)
                    Resume(card.saved?.progress ?: 0f)
                }
            }
            Caption(captionOf(card), focused, ServiceCardMetrics.PosterW, look)
        }
    }
}

/**
 * 16:9 card. Part B's StreamingTitle carries no backdrop, and asking for one would be a provider
 * request per card, so the card shows the whole poster at its start over a field of the poster's
 * own colours (PosterField), with the title beside it. Never crops a poster to 16:9.
 */
@Composable
fun ServiceWideCard(
    card: RailCard,
    onClick: () -> Unit,
    onMenu: () -> Unit,
    onFocus: (Boolean) -> Unit,
    modifier: Modifier = Modifier,
    rank: Int? = null,
) {
    val look = LocalServiceLook.current
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val title = card.shown
    val locked = title?.locked == true || title == null
    Row {
        if (rank != null) Rank(rank, ServiceCardMetrics.WideH, look)
        Column(Modifier.width(ServiceCardMetrics.WideW)) {
            CardFrame(
                ServiceCardMetrics.WideW, ServiceCardMetrics.WideH, focused,
                onClick = onClick, onMenu = onMenu,
                onFocus = {
                    focused = it
                    onFocus(it)
                },
                modifier = modifier,
            ) {
                // One request gives the poster and the field behind the card (PosterArt).
                val art = if (locked) null else rememberPosterArt(title.poster)
                if (art != null) PosterField(art.field, colors.surface3, Modifier.fillMaxSize())
                Row(Modifier.fillMaxSize()) {
                    if (locked || art == null) {
                        LockedFace(Modifier.width(WidePosterW).fillMaxHeight())
                    } else {
                        Box(Modifier.width(WidePosterW).fillMaxHeight().background(colors.surface2)) {
                            if (title.poster.isNotEmpty()) {
                                AsyncImage(
                                    model = art.request, contentDescription = null, modifier = Modifier.fillMaxSize(),
                                    contentScale = ContentScale.Crop, onSuccess = art.onPoster,
                                )
                            }
                        }
                    }
                    // The text side: the colour field under a scrim, so light text reads on any poster.
                    Column(
                        Modifier
                            .fillMaxSize()
                            .background(if (locked) colors.surface2 else colors.scrim)
                            .padding(start = 10.dp, end = 8.dp, top = 10.dp, bottom = 10.dp),
                        verticalArrangement = Arrangement.Bottom,
                    ) {
                        val name = if (locked) stringResource(R.string.streaming_locked) else title.name
                        val nameStyle = (look?.title() ?: Tsr.type.title).copy(fontSize = 14.sp, lineHeight = 17.sp)
                        Text(
                            if (locked) look.cased(TextPart.CAPTION, name) else look.cased(TextPart.TITLE, name),
                            style = nameStyle,
                            color = if (locked) colors.fgMuted else colors.onImage,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis,
                        )
                        val year = if (locked) "" else title.year
                        if (year.isNotEmpty()) {
                            Spacer(Modifier.height(2.dp))
                            Text(year, style = Tsr.type.caption, color = colors.onImageMuted, maxLines = 1)
                        }
                    }
                }
                if (!locked) {
                    Badge(title.badge)
                    Resume(card.saved?.progress ?: 0f)
                }
            }
            // The name is on the card; the line under it carries a saved episode's label.
            Caption(card.saved?.label.orEmpty(), focused, ServiceCardMetrics.WideW, look)
        }
    }
}

/** Disney+ brand tile: ServiceFacet.brandName in the look's display face on a card of the look's surface. No logos. */
@Composable
fun BrandTile(facet: ServiceFacet, onClick: () -> Unit, onFocus: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val look = LocalServiceLook.current
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val name = facet.brandName ?: facet.id
    Column(Modifier.width(ServiceCardMetrics.WideW)) {
        CardFrame(
            ServiceCardMetrics.WideW, ServiceCardMetrics.WideH, focused,
            onClick = onClick, onMenu = null,
            onFocus = {
                focused = it
                onFocus(it)
            },
            modifier = modifier,
            face = colors.surface2,
        ) {
            // A low light along the foot in the look's glow (its halo colour), the service colour when it
            // has none: the brand stays words, the tile stays the look's. Disney+'s accent is white, and
            // a white light read as a grey wash; its glow is the aurora cyan.
            val glow = Tsr.look.haloColor ?: colors.accent
            Box(Modifier.fillMaxSize().background(Brush.verticalGradient(0.45f to Color.Transparent, 1f to glow.copy(alpha = glow.alpha * 0.34f))))
            // Tracked capitals run wide: a long name ("National Geographic") steps down in size to
            // fit its two lines whole rather than end in an ellipsis.
            val style = look.tracked(TextPart.BRAND, look?.headline() ?: Tsr.type.headline)
            BasicText(
                look.cased(TextPart.BRAND, name),
                modifier = Modifier.align(Alignment.Center).padding(horizontal = 12.dp),
                style = style.merge(color = colors.fg, textAlign = TextAlign.Center),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
                autoSize = TextAutoSize.StepBased(minFontSize = 14.sp, maxFontSize = style.fontSize, stepSize = 1.sp),
            )
        }
        Spacer(Modifier.height(ServiceCardMetrics.Caption))
    }
}

/** The last card of a rail whose row holds more titles than it shows. */
@Composable
fun SeeAllTile(kind: CardKind, onClick: () -> Unit, onFocus: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val colors = Tsr.colors
    var focused by remember { mutableStateOf(false) }
    val w = ServiceCardMetrics.width(kind)
    Column(Modifier.width(w)) {
        CardFrame(
            w, ServiceCardMetrics.height(kind), focused,
            onClick = onClick, onMenu = null,
            onFocus = {
                focused = it
                onFocus(it)
            },
            modifier = modifier,
            face = if (focused) colors.selected else colors.surface2,
        ) {
            Column(Modifier.align(Alignment.Center), horizontalAlignment = Alignment.CenterHorizontally) {
                Box(
                    Modifier.size(36.dp).clip(CircleShape).background(if (focused) colors.accent else colors.surface3),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(
                        painterResource(R.drawable.ic_settings_chevron), contentDescription = null, modifier = Modifier.size(20.dp),
                        tint = if (focused) colors.accentFg else colors.fg,
                    )
                }
                Spacer(Modifier.height(8.dp))
                Text(stringResource(R.string.streaming_see_all), style = Tsr.type.body, fontWeight = FontWeight.Medium, color = colors.fg, maxLines = 1)
            }
        }
        Spacer(Modifier.height(ServiceCardMetrics.Caption))
    }
}
