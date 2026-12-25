//! Paints a [`Scene`]'s shapes with Direct2D's software renderer and sets its
//! text with DirectWrite, in the page's own typeface (Geist, with Inter for
//! Greek, unpacked from the same woff2 files the page uses). Scripts neither
//! has, Arabic and Japanese among them, come from the system's fonts.
//!
//! The bitmap a strip is painted into exists only while it is painted: Windows
//! keeps its own copy of a layered window, and a 4K foot would otherwise hold
//! 10 MB here. Only the rows that change are ever touched.

use super::icons::{self, Icon, Seg};
use super::scene::{Align, Color, Measure, Node, Paint, Rect, Style, HALO, RING};
use std::cell::{OnceCell, RefCell};
use std::collections::HashMap;
use windows::core::{w, Interface, Result, HSTRING, PCWSTR};
use windows::Win32::Foundation::{COLORREF, D2DERR_RECREATE_TARGET, HWND, POINT, RECT, SIZE};
use windows::Win32::Graphics::Direct2D::Common::*;
use windows::Win32::Graphics::Direct2D::*;
use windows::Win32::Graphics::DirectWrite::*;
use windows::Win32::Graphics::Dxgi::Common::DXGI_FORMAT_B8G8R8A8_UNORM;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::WindowsAndMessaging::{
    UpdateLayeredWindowIndirect, ULW_ALPHA, UPDATELAYEREDWINDOWINFO,
};

/// A point for Direct2D. Its vector type lives in a crate this one does not
/// depend on, so it is taken from a struct that has one.
macro_rules! pt {
    ($x:expr, $y:expr) => {{
        let mut e = D2D1_ELLIPSE::default();
        e.point.X = $x;
        e.point.Y = $y;
        e.point
    }};
}

/// A woff2 file and the characters it is asked for.
struct Font {
    woff2: &'static [u8],
    ranges: &'static [(u32, u32)],
}

/// The first is the typeface; the others hold what it has no letters for.
const FONTS: [Font; 4] = [
    Font {
        woff2: include_bytes!("fonts/geist-latin-wght-normal.woff2"),
        ranges: &[],
    },
    Font {
        woff2: include_bytes!("fonts/geist-latin-ext-wght-normal.woff2"),
        ranges: &[(0x100, 0x24f), (0x1e00, 0x1eff), (0x20a0, 0x20c0)],
    },
    Font {
        woff2: include_bytes!("fonts/geist-cyrillic-wght-normal.woff2"),
        ranges: &[
            (0x400, 0x45f),
            (0x490, 0x491),
            (0x4b0, 0x4b1),
            (0x2116, 0x2116),
        ],
    },
    Font {
        woff2: include_bytes!("fonts/inter-greek-wght-normal.woff2"),
        ranges: &[(0x370, 0x3ff)],
    },
];

/// Text layouts kept between two builds of the scene.
const LAYOUTS_KEPT: usize = 96;

/// The typeface as DirectWrite knows it, and its height above and below the
/// baseline for a size of 1.
struct Face {
    family: HSTRING,
    collection: Option<IDWriteFontCollection>,
    ascent: f32,
    descent: f32,
}

type LayoutKey = (String, [u32; 6], bool, bool);

pub struct Gfx {
    d2d: ID2D1Factory,
    dwrite: IDWriteFactory5,
    memory_fonts: IDWriteInMemoryFontFileLoader,
    fallback: Option<IDWriteFontFallback>,
    face: Face,
    tabular: IDWriteTypography,
    round: ID2D1StrokeStyle,
    icons: RefCell<HashMap<u8, ID2D1PathGeometry>>,
    layouts: RefCell<HashMap<LayoutKey, IDWriteTextLayout>>,
    target: OnceCell<ID2D1DCRenderTarget>,
}

impl Drop for Gfx {
    fn drop(&mut self) {
        self.layouts.borrow_mut().clear();
        self.fallback = None;
        self.face.collection = None;
        // SAFETY: registered in `new`, and nothing uses its fonts any more.
        unsafe {
            let _ = self.dwrite.UnregisterFontFileLoader(&self.memory_fonts);
        }
    }
}

/// Unpacks one woff2 into a collection of its own: the files share a family
/// name, and in one collection only one of them would answer to it.
///
/// # Safety
/// `loader` must be registered with `dwrite`.
unsafe fn collection(
    dwrite: &IDWriteFactory5,
    loader: &IDWriteInMemoryFontFileLoader,
    woff2: &[u8],
) -> Result<(HSTRING, IDWriteFontCollection)> {
    unsafe {
        let stream = dwrite.UnpackFontFile(
            DWRITE_CONTAINER_TYPE_WOFF2,
            woff2.as_ptr().cast(),
            woff2.len() as u32,
        )?;
        let size = stream.GetFileSize()?;
        let (mut data, mut context) = (std::ptr::null_mut(), std::ptr::null_mut());
        stream.ReadFileFragment(&mut data, 0, size, &mut context)?;
        // Without an owner the loader copies the bytes.
        let file = loader.CreateInMemoryFontFileReference(dwrite, data, size as u32, None);
        stream.ReleaseFileFragment(context);
        let builder = dwrite.CreateFontSetBuilder()?;
        builder.AddFontFile(&file?)?;
        let fonts = dwrite.CreateFontCollectionFromFontSet(&builder.CreateFontSet()?)?;
        let names = fonts.GetFontFamily(0)?.GetFamilyNames()?;
        let mut name = vec![0u16; names.GetStringLength(0)? as usize + 1];
        names.GetString(0, &mut name)?;
        name.pop();
        Ok((HSTRING::from_wide(&name), fonts.cast()?))
    }
}

/// # Safety
/// `face.collection` must outlive the call.
unsafe fn metrics(dwrite: &IDWriteFactory5, face: &mut Face) -> Result<()> {
    unsafe {
        let fonts = match &face.collection {
            Some(fonts) => fonts.clone(),
            None => {
                let mut system = None;
                let factory: IDWriteFactory = dwrite.cast()?;
                factory.GetSystemFontCollection(&mut system, false)?;
                match system {
                    Some(system) => system,
                    None => return Ok(()),
                }
            }
        };
        let (mut at, mut found) = (0, Default::default());
        fonts.FindFamilyName(&face.family, &mut at, &mut found)?;
        if !found.as_bool() {
            return Ok(());
        }
        let font = fonts.GetFontFamily(at)?.GetFirstMatchingFont(
            DWRITE_FONT_WEIGHT_SEMI_BOLD,
            DWRITE_FONT_STRETCH_NORMAL,
            DWRITE_FONT_STYLE_NORMAL,
        )?;
        let mut m = DWRITE_FONT_METRICS::default();
        font.GetMetrics(&mut m);
        let em = f32::from(m.designUnitsPerEm).max(1.0);
        face.ascent = f32::from(m.ascent) / em;
        face.descent = f32::from(m.descent) / em;
        Ok(())
    }
}

impl Gfx {
    pub fn new() -> Result<Self> {
        // SAFETY: creates device-independent objects, all used on this thread.
        unsafe {
            let d2d: ID2D1Factory = D2D1CreateFactory(D2D1_FACTORY_TYPE_SINGLE_THREADED, None)?;
            // Isolated: the fonts and caches go when the bar does.
            let dwrite: IDWriteFactory5 = DWriteCreateFactory(DWRITE_FACTORY_TYPE_ISOLATED)?;
            let memory_fonts = dwrite.CreateInMemoryFontFileLoader()?;
            dwrite.RegisterFontFileLoader(&memory_fonts)?;

            let mut face = Face {
                family: HSTRING::from("Segoe UI"),
                collection: None,
                ascent: 1.079,
                descent: 0.251,
            };
            let fallback = dwrite.CreateFontFallbackBuilder()?;
            for (i, Font { woff2, ranges }) in FONTS.iter().enumerate() {
                let (family, fonts) = match collection(&dwrite, &memory_fonts, woff2) {
                    Ok(font) => font,
                    Err(err) => {
                        tracing::warn!(%err, "player bar: a font did not load");
                        continue;
                    }
                };
                if i == 0 {
                    face.family = family;
                    face.collection = Some(fonts);
                    continue;
                }
                let ranges: Vec<DWRITE_UNICODE_RANGE> = ranges
                    .iter()
                    .map(|&(first, last)| DWRITE_UNICODE_RANGE { first, last })
                    .collect();
                fallback.AddMapping(
                    &ranges,
                    &[family.as_ptr()],
                    &fonts,
                    PCWSTR::null(),
                    PCWSTR::null(),
                    1.0,
                )?;
            }
            fallback.AddMappings(&dwrite.GetSystemFontFallback()?)?;
            let fallback = fallback.CreateFontFallback()?;
            if let Err(err) = metrics(&dwrite, &mut face) {
                tracing::warn!(%err, "player bar: no font metrics");
            }

            let tabular = dwrite.CreateTypography()?;
            tabular.AddFontFeature(DWRITE_FONT_FEATURE {
                nameTag: DWRITE_FONT_FEATURE_TAG_TABULAR_FIGURES,
                parameter: 1,
            })?;
            let round = d2d.CreateStrokeStyle(
                &D2D1_STROKE_STYLE_PROPERTIES {
                    startCap: D2D1_CAP_STYLE_ROUND,
                    endCap: D2D1_CAP_STYLE_ROUND,
                    dashCap: D2D1_CAP_STYLE_ROUND,
                    lineJoin: D2D1_LINE_JOIN_ROUND,
                    miterLimit: 10.0,
                    dashStyle: D2D1_DASH_STYLE_SOLID,
                    dashOffset: 0.0,
                },
                None,
            )?;
            Ok(Self {
                d2d,
                dwrite,
                memory_fonts,
                fallback: Some(fallback),
                face,
                tabular,
                round,
                icons: RefCell::default(),
                layouts: RefCell::default(),
                target: OnceCell::new(),
            })
        }
    }

    // ---- Text --------------------------------------------------------------

    /// The text set in a box `width` wide, from the cache when it was set so
    /// before.
    fn layout(
        &self,
        text: &str,
        style: &Style,
        width: f32,
        wrap: bool,
    ) -> Result<IDWriteTextLayout> {
        let key: LayoutKey = (
            text.to_owned(),
            [
                style.size.to_bits(),
                style.line.to_bits(),
                style.weight as u32,
                style.track.to_bits(),
                width.to_bits(),
                style.lines,
            ],
            style.tabular,
            wrap,
        );
        if let Some(found) = self.layouts.borrow().get(&key) {
            return Ok(found.clone());
        }
        let layout = self.set(text, style, width, wrap)?;
        let mut kept = self.layouts.borrow_mut();
        if kept.len() >= LAYOUTS_KEPT {
            kept.clear();
        }
        kept.insert(key, layout.clone());
        Ok(layout)
    }

    fn set(&self, text: &str, style: &Style, width: f32, wrap: bool) -> Result<IDWriteTextLayout> {
        let text: Vec<u16> = text.encode_utf16().collect();
        let all = DWRITE_TEXT_RANGE {
            startPosition: 0,
            length: text.len() as u32,
        };
        // SAFETY: DirectWrite objects of this thread; every slice outlives
        // the call it is passed to.
        unsafe {
            let format = self.dwrite.CreateTextFormat(
                &self.face.family,
                self.face.collection.as_ref(),
                DWRITE_FONT_WEIGHT(style.weight),
                DWRITE_FONT_STYLE_NORMAL,
                DWRITE_FONT_STRETCH_NORMAL,
                style.size,
                w!(""),
            )?;
            let height = style.line * style.lines as f32;
            let layout = self
                .dwrite
                .CreateTextLayout(&text, &format, width, height)?;
            // CSS puts the letters in the middle of their line, by the first
            // font's rounded height whatever font a letter comes from, and
            // Chromium drops the odd half pixel.
            let ascent = (self.face.ascent * style.size).round();
            let descent = (self.face.descent * style.size).round();
            let baseline = ((style.line - ascent - descent) / 2.0).floor() + ascent;
            layout.SetLineSpacing(DWRITE_LINE_SPACING_METHOD_UNIFORM, style.line, baseline)?;
            layout.SetWordWrapping(if wrap {
                DWRITE_WORD_WRAPPING_WRAP
            } else {
                DWRITE_WORD_WRAPPING_NO_WRAP
            })?;
            if first_strong_is_rtl(&String::from_utf16_lossy(&text)) {
                layout.SetReadingDirection(DWRITE_READING_DIRECTION_RIGHT_TO_LEFT)?;
            }
            let layout2: IDWriteTextLayout2 = layout.cast()?;
            layout2.SetCharacterSpacing(0.0, style.track, 0.0, all)?;
            layout2.SetFontFallback(self.fallback.as_ref())?;
            if style.tabular {
                layout.SetTypography(&self.tabular, all)?;
            }
            Ok(layout)
        }
    }

    /// The text as it is drawn: cut short with dots where its box ends.
    fn boxed(
        &self,
        text: &str,
        style: &Style,
        rect: &Rect,
        align: Align,
    ) -> Result<IDWriteTextLayout> {
        let wrap = style.lines > 1;
        // A hair wider than measured, so rounding never cuts a letter.
        let layout = self.layout(text, style, rect.w + 0.5, wrap)?;
        let rtl = first_strong_is_rtl(text);
        // SAFETY: as in `set`.
        unsafe {
            layout.SetTextAlignment(match align {
                Align::Center => DWRITE_TEXT_ALIGNMENT_CENTER,
                Align::Left if rtl => DWRITE_TEXT_ALIGNMENT_TRAILING,
                Align::Right if !rtl => DWRITE_TEXT_ALIGNMENT_TRAILING,
                _ => DWRITE_TEXT_ALIGNMENT_LEADING,
            })?;
            let mut trimming = DWRITE_TRIMMING::default();
            let mut sign = None;
            layout.GetTrimming(&mut trimming, &mut sign)?;
            if sign.is_none() {
                let sign = self.dwrite.CreateEllipsisTrimmingSign(&layout)?;
                trimming.granularity = DWRITE_TRIMMING_GRANULARITY_CHARACTER;
                layout.SetTrimming(&trimming, &sign)?;
            }
        }
        Ok(layout)
    }

    // ---- Shapes ------------------------------------------------------------

    fn icon(&self, icon: Icon) -> Result<ID2D1PathGeometry> {
        if let Some(found) = self.icons.borrow().get(&(icon as u8)) {
            return Ok(found.clone());
        }
        // SAFETY: a geometry of this thread's factory, filled once and closed.
        let path = unsafe {
            let path = self.d2d.CreatePathGeometry()?;
            let sink = path.Open()?;
            sink.SetFillMode(D2D1_FILL_MODE_WINDING);
            let mut open = false;
            for seg in icons::segments(icon.data()) {
                match seg {
                    Seg::Move(x, y) => {
                        if open {
                            sink.EndFigure(D2D1_FIGURE_END_OPEN);
                        }
                        sink.BeginFigure(pt!(x, y), D2D1_FIGURE_BEGIN_FILLED);
                        open = true;
                    }
                    Seg::Line(x, y) => sink.AddLine(pt!(x, y)),
                    Seg::Cubic(c) => sink.AddBezier(&D2D1_BEZIER_SEGMENT {
                        point1: pt!(c[0], c[1]),
                        point2: pt!(c[2], c[3]),
                        point3: pt!(c[4], c[5]),
                    }),
                    Seg::Arc {
                        r,
                        large,
                        sweep,
                        x,
                        y,
                    } => sink.AddArc(&arc(r, large, sweep, x, y)),
                    Seg::Close => {
                        sink.EndFigure(D2D1_FIGURE_END_CLOSED);
                        open = false;
                    }
                }
            }
            if open {
                sink.EndFigure(D2D1_FIGURE_END_OPEN);
            }
            sink.Close()?;
            path
        };
        self.icons.borrow_mut().insert(icon as u8, path.clone());
        Ok(path)
    }

    fn target(&self) -> Result<&ID2D1DCRenderTarget> {
        if let Some(target) = self.target.get() {
            return Ok(target);
        }
        let properties = D2D1_RENDER_TARGET_PROPERTIES {
            r#type: D2D1_RENDER_TARGET_TYPE_SOFTWARE,
            pixelFormat: D2D1_PIXEL_FORMAT {
                format: DXGI_FORMAT_B8G8R8A8_UNORM,
                alphaMode: D2D1_ALPHA_MODE_PREMULTIPLIED,
            },
            // One unit is one pixel, whatever the screen's scale.
            dpiX: 96.0,
            dpiY: 96.0,
            ..Default::default()
        };
        // SAFETY: a target of this thread's factory; `properties` is valid.
        let target = unsafe {
            let target = self.d2d.CreateDCRenderTarget(&properties)?;
            // Transparent ground: subpixel smoothing would fringe.
            target.SetTextAntialiasMode(D2D1_TEXT_ANTIALIAS_MODE_GRAYSCALE);
            target
        };
        Ok(self.target.get_or_init(|| target))
    }
}

fn arc(r: f32, large: bool, sweep: bool, x: f32, y: f32) -> D2D1_ARC_SEGMENT {
    D2D1_ARC_SEGMENT {
        point: pt!(x, y),
        size: D2D_SIZE_F {
            width: r,
            height: r,
        },
        rotationAngle: 0.0,
        sweepDirection: if sweep {
            D2D1_SWEEP_DIRECTION_CLOCKWISE
        } else {
            D2D1_SWEEP_DIRECTION_COUNTER_CLOCKWISE
        },
        arcSize: if large {
            D2D1_ARC_SIZE_LARGE
        } else {
            D2D1_ARC_SIZE_SMALL
        },
    }
}

/// Right-to-left letters come before any left-to-right one (`dir="auto"`).
fn first_strong_is_rtl(text: &str) -> bool {
    text.chars().find(|c| c.is_alphabetic()).is_some_and(
        |c| matches!(c, '\u{590}'..='\u{8ff}' | '\u{fb1d}'..='\u{fdff}' | '\u{fe70}'..='\u{feff}'),
    )
}

impl Measure for Gfx {
    fn width(&self, text: &str, style: &Style) -> f32 {
        let mut m = DWRITE_TEXT_METRICS::default();
        // SAFETY: `m` outlives the call.
        self.layout(text, style, 1.0, false)
            .and_then(|l| unsafe { l.GetMetrics(&mut m) })
            .map_or(0.0, |()| m.widthIncludingTrailingWhitespace)
    }

    fn balanced(&self, text: &str, style: &Style, max: f32) -> (f32, u32) {
        let mut m = DWRITE_TEXT_METRICS::default();
        // Not from the cache: its box changes size below.
        let Ok(layout) = self.set(text, style, max, true) else {
            return (max, 1);
        };
        // SAFETY: a layout of this thread; `m` outlives the calls.
        unsafe {
            if layout.GetMetrics(&mut m).is_err() {
                return (max, 1);
            }
            let lines = m.lineCount.max(1);
            if lines == 1 || lines > style.lines {
                return (m.widthIncludingTrailingWhitespace.min(max), lines);
            }
            let (mut low, mut high) = (max / lines as f32 / 2.0, max);
            while high - low > 1.0 {
                let mid = (low + high) / 2.0;
                let fits = layout.SetMaxWidth(mid).is_ok()
                    && layout.GetMetrics(&mut m).is_ok()
                    && m.lineCount <= lines
                    && m.width <= mid;
                if fits {
                    high = mid;
                } else {
                    low = mid;
                }
            }
            (high, lines)
        }
    }
}

/// A strip of shade: how dark it is (alpha) at each px from its top.
pub type Shade = Vec<(f32, f32)>;

/// Paints `dirty` of a strip and hands it to its layered window. `origin` is
/// where the strip's top left corner lies in the coordinates of `nodes`;
/// `dirty` is in those too.
pub struct Strip<'a> {
    pub hwnd: HWND,
    /// Screen position and size, px.
    pub at: POINT,
    pub size: SIZE,
    pub origin_y: f32,
    pub shade: Shade,
    pub nodes: &'a [Node],
    /// Everything when `None`: a new size, or a window not shown yet.
    pub dirty: Option<Rect>,
    pub alpha: u8,
}

impl Gfx {
    pub fn paint(&mut self, strip: &Strip) -> Result<()> {
        match self.paint_once(strip) {
            Err(e) if e.code() == D2DERR_RECREATE_TARGET => {
                self.target = OnceCell::new();
                self.paint_once(strip)
            }
            done => done,
        }
    }

    fn paint_once(&self, strip: &Strip) -> Result<()> {
        let SIZE { cx, cy } = strip.size;
        let full = Rect::new(0.0, 0.0, cx as f32, cy as f32);
        let area = strip
            .dirty
            .map_or(full, |d| Rect::new(d.x, d.y - strip.origin_y, d.w, d.h));
        let rect = RECT {
            left: (area.x.floor() as i32).clamp(0, cx),
            top: (area.y.floor() as i32).clamp(0, cy),
            right: (area.right().ceil() as i32).clamp(0, cx),
            bottom: (area.bottom().ceil() as i32).clamp(0, cy),
        };
        if rect.left >= rect.right || rect.top >= rect.bottom {
            return Ok(());
        }
        let bitmap = Bitmap::new(cx, cy)?;
        let target = self.target()?;
        // SAFETY: the bitmap's DC lives past EndDraw and the update; every
        // structure passed by pointer outlives its call.
        unsafe {
            target.BindDC(bitmap.dc, &rect)?;
            target.BeginDraw();
            target.Clear(Some(&D2D1_COLOR_F::default()));
            let shift = (rect.left as f32, rect.top as f32 + strip.origin_y);
            let drawn = self.draw(target, strip, rect, shift);
            target.EndDraw(None, None)?;
            drawn?;
            let source = POINT::default();
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: strip.alpha,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let update = UPDATELAYEREDWINDOWINFO {
                cbSize: std::mem::size_of::<UPDATELAYEREDWINDOWINFO>() as u32,
                hdcDst: HDC::default(),
                pptDst: &strip.at,
                psize: &strip.size,
                hdcSrc: bitmap.dc,
                pptSrc: &source,
                crKey: COLORREF(0),
                pblend: &blend,
                dwFlags: ULW_ALPHA,
                prcDirty: if strip.dirty.is_some() {
                    &rect
                } else {
                    std::ptr::null()
                },
            };
            UpdateLayeredWindowIndirect(strip.hwnd, &update).ok()
        }
    }

    /// # Safety
    /// Between `BeginDraw` and `EndDraw` of `t`.
    unsafe fn draw(
        &self,
        t: &ID2D1DCRenderTarget,
        strip: &Strip,
        rect: RECT,
        shift: (f32, f32),
    ) -> Result<()> {
        unsafe {
            let brush = t.CreateSolidColorBrush(&D2D1_COLOR_F::default(), None)?;
            let ink = |c: Color| {
                brush.SetColor(&D2D1_COLOR_F {
                    r: c[0],
                    g: c[1],
                    b: c[2],
                    a: c[3],
                });
                &brush
            };
            let size = D2D_RECT_F {
                left: 0.0,
                top: 0.0,
                right: (rect.right - rect.left) as f32,
                bottom: (rect.bottom - rect.top) as f32,
            };

            let height = strip.size.cy as f32;
            let stops: Vec<D2D1_GRADIENT_STOP> = strip
                .shade
                .iter()
                .map(|&(y, a)| D2D1_GRADIENT_STOP {
                    position: y / height,
                    color: D2D1_COLOR_F {
                        a,
                        ..Default::default()
                    },
                })
                .collect();
            let stops =
                t.CreateGradientStopCollection(&stops, D2D1_GAMMA_2_2, D2D1_EXTEND_MODE_CLAMP)?;
            let shade = t.CreateLinearGradientBrush(
                &D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES {
                    startPoint: pt!(0.0, -rect.top as f32),
                    endPoint: pt!(0.0, height - rect.top as f32),
                },
                None,
                &stops,
            )?;
            t.FillRectangle(&size, &shade);

            let dirty = Rect::new(shift.0, shift.1, size.right, size.bottom);
            for node in strip.nodes.iter().filter(|n| n.bounds.intersects(&dirty)) {
                match &node.paint {
                    Paint::Pill {
                        rect,
                        fill,
                        ring,
                        halo,
                        left,
                        right,
                    } => {
                        let r = moved(rect, shift);
                        if *halo > 0.0 {
                            let around = inset(&r, -halo / 2.0);
                            t.DrawRoundedRectangle(&rounded(around), ink(HALO), *halo, None);
                        }
                        if *left && *right {
                            t.FillRoundedRectangle(&rounded(r), ink(*fill));
                            if *ring > 0.0 {
                                let edge = inset(&r, ring / 2.0);
                                t.DrawRoundedRectangle(&rounded(edge), ink(RING), *ring, None);
                            }
                        } else {
                            t.FillGeometry(&self.half(r, *left)?, ink(*fill), None);
                            if *ring > 0.0 {
                                let edge = self.half(inset(&r, ring / 2.0), *left)?;
                                t.DrawGeometry(&edge, ink(RING), *ring, None);
                            }
                        }
                    }
                    Paint::Track { rect, parts } => {
                        let r = moved(rect, shift);
                        let stops: Vec<D2D1_GRADIENT_STOP> = parts
                            .iter()
                            .enumerate()
                            .flat_map(|(i, &(from, c))| {
                                let to = parts.get(i + 1).map_or(1.0, |p| p.0);
                                let color = D2D1_COLOR_F {
                                    r: c[0],
                                    g: c[1],
                                    b: c[2],
                                    a: c[3],
                                };
                                [from, to].map(|position| D2D1_GRADIENT_STOP { position, color })
                            })
                            .collect();
                        let stops = t.CreateGradientStopCollection(
                            &stops,
                            D2D1_GAMMA_2_2,
                            D2D1_EXTEND_MODE_CLAMP,
                        )?;
                        let line = t.CreateLinearGradientBrush(
                            &D2D1_LINEAR_GRADIENT_BRUSH_PROPERTIES {
                                startPoint: pt!(r.left, 0.0),
                                endPoint: pt!(r.right, 0.0),
                            },
                            None,
                            &stops,
                        )?;
                        t.FillRoundedRectangle(&rounded(r), &line);
                    }
                    Paint::Icon {
                        icon,
                        rect,
                        color,
                        stroke,
                        filled,
                    } => {
                        let path = self.icon(*icon)?;
                        let mut back = Default::default();
                        t.GetTransform(&mut back);
                        let scale = rect.w / 24.0;
                        let mut m = back;
                        m.M11 = scale;
                        m.M22 = scale;
                        m.M31 = rect.x - shift.0;
                        m.M32 = rect.y - shift.1;
                        t.SetTransform(&m);
                        if *filled {
                            t.FillGeometry(&path, ink(*color), None);
                        }
                        t.DrawGeometry(&path, ink(*color), stroke / scale, &self.round);
                        t.SetTransform(&back);
                    }
                    Paint::Text {
                        text,
                        rect,
                        style,
                        align,
                        color,
                    } => {
                        let layout = self.boxed(text, style, rect, *align)?;
                        // Colour glyphs, so a flag in a channel's name is one.
                        t.DrawTextLayout(
                            pt!(rect.x - shift.0, rect.y - shift.1),
                            &layout,
                            ink(*color),
                            D2D1_DRAW_TEXT_OPTIONS_ENABLE_COLOR_FONT,
                        );
                    }
                    Paint::Shadow { rect, blur, drop } => {
                        // Rings laid over each other: near enough to a blur of
                        // 0.35 black, which this renderer does not have.
                        let r = moved(
                            &Rect {
                                y: rect.y + drop,
                                ..*rect
                            },
                            shift,
                        );
                        const RINGS: u32 = 8;
                        for i in 0..RINGS {
                            let out = blur * 0.5 * (1.0 - 2.0 * i as f32 / RINGS as f32);
                            let shade = ink([0.0, 0.0, 0.0, 0.35 / RINGS as f32]);
                            t.FillRoundedRectangle(&rounded(inset(&r, -out)), shade);
                        }
                    }
                    Paint::Spinner { rect, turn } => {
                        let r = moved(rect, shift);
                        let stroke = rect.w * 5.0 / 48.0;
                        let radius = rect.w * 20.0 / 48.0;
                        let (cx, cy) = ((r.left + r.right) / 2.0, (r.top + r.bottom) / 2.0);
                        let ring = D2D1_ELLIPSE {
                            point: pt!(cx, cy),
                            radiusX: radius,
                            radiusY: radius,
                        };
                        t.DrawEllipse(&ring, ink([1.0, 1.0, 1.0, 0.15]), stroke, None);
                        let at = |turn: f32| {
                            let a = turn * std::f32::consts::TAU;
                            (cx + radius * a.sin(), cy - radius * a.cos())
                        };
                        let ((x0, y0), (x1, y1)) = (at(*turn), at(turn + 0.25));
                        let path = self.d2d.CreatePathGeometry()?;
                        let sink = path.Open()?;
                        sink.BeginFigure(pt!(x0, y0), D2D1_FIGURE_BEGIN_HOLLOW);
                        sink.AddArc(&arc(radius, false, true, x1, y1));
                        sink.EndFigure(D2D1_FIGURE_END_OPEN);
                        sink.Close()?;
                        t.DrawGeometry(&path, ink([1.0; 4]), stroke, &self.round);
                    }
                }
            }
            Ok(())
        }
    }

    /// A pill cut in two: round on one side, straight on the other.
    ///
    /// # Safety
    /// Only builds a geometry; called while drawing.
    unsafe fn half(&self, r: D2D_RECT_F, left: bool) -> Result<ID2D1PathGeometry> {
        let radius = (r.bottom - r.top) / 2.0;
        // Clockwise from the straight side's corner.
        let (flat, round, flat_y, round_y) = if left {
            (r.right, r.left + radius, r.bottom, r.top)
        } else {
            (r.left, r.right - radius, r.top, r.bottom)
        };
        unsafe {
            let path = self.d2d.CreatePathGeometry()?;
            let sink = path.Open()?;
            sink.BeginFigure(pt!(flat, flat_y), D2D1_FIGURE_BEGIN_FILLED);
            sink.AddLine(pt!(round, flat_y));
            sink.AddArc(&arc(radius, false, true, round, round_y));
            sink.AddLine(pt!(flat, round_y));
            sink.EndFigure(D2D1_FIGURE_END_CLOSED);
            sink.Close()?;
            Ok(path)
        }
    }
}

fn moved(r: &Rect, shift: (f32, f32)) -> D2D_RECT_F {
    D2D_RECT_F {
        left: r.x - shift.0,
        top: r.y - shift.1,
        right: r.right() - shift.0,
        bottom: r.bottom() - shift.1,
    }
}

fn inset(r: &D2D_RECT_F, by: f32) -> D2D_RECT_F {
    D2D_RECT_F {
        left: r.left + by,
        top: r.top + by,
        right: r.right - by,
        bottom: r.bottom - by,
    }
}

fn rounded(rect: D2D_RECT_F) -> D2D1_ROUNDED_RECT {
    let radius = (rect.right - rect.left).min(rect.bottom - rect.top) / 2.0;
    D2D1_ROUNDED_RECT {
        rect,
        radiusX: radius,
        radiusY: radius,
    }
}

/// A top-down 32-bit bitmap in a DC of its own, for the length of one paint.
struct Bitmap {
    dc: HDC,
    bitmap: HBITMAP,
    before: HGDIOBJ,
}

impl Bitmap {
    fn new(width: i32, height: i32) -> Result<Self> {
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: width,
                biHeight: -height,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: `info` and `bits` outlive the call; what was made is freed
        // here on failure and in `drop` otherwise.
        unsafe {
            let dc = CreateCompatibleDC(None);
            if dc.is_invalid() {
                return Err(windows::core::Error::from_thread());
            }
            let mut bits = std::ptr::null_mut();
            match CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut bits, None, 0) {
                Ok(bitmap) => Ok(Self {
                    dc,
                    bitmap,
                    before: SelectObject(dc, bitmap.into()),
                }),
                Err(err) => {
                    let _ = DeleteDC(dc);
                    Err(err)
                }
            }
        }
    }
}

impl Drop for Bitmap {
    fn drop(&mut self) {
        // SAFETY: this struct owns both; the bitmap is put out of use first.
        unsafe {
            SelectObject(self.dc, self.before);
            let _ = DeleteObject(self.bitmap.into());
            let _ = DeleteDC(self.dc);
        }
    }
}
