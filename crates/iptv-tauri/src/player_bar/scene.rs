//! What the bar looks like: the full window's layout of the web player
//! (`.cine-*` in player.css and the classes in `components/cinema`), worked out
//! as flat lists of shapes in physical px of the main window's client area.
//! Nothing here touches Windows; text is measured through [`Measure`].

use super::icons::Icon;
use super::{format_time, BarInfo, BarState, PageAsk};

/// Straight (not premultiplied) red, green, blue, alpha.
pub type Color = [f32; 4];

const WHITE: Color = [1.0, 1.0, 1.0, 1.0];
/// `--color-fg-muted`
const MUTED: Color = rgb(0xd6_d9d7);
/// `--color-pale` and `--color-ink`: this is on.
const PALE: Color = rgb(0xd6_e8dd);
const INK: Color = rgb(0x11_1b15);
/// The text on white.
const DARK: Color = rgb(0x0c_0d0b);
const LIVE_DOT: Color = rgb(0xff_4b3e);
const LIVE_DOT_ON_WHITE: Color = rgb(0xc8_281c);
/// `--color-live`, the Record pill's icon.
const LIVE: Color = rgb(0xff_c0b8);
/// `.cine-ctl`, at rest and under the pointer, and its hairline.
const CTL: Color = [20.0 / 255.0, 20.0 / 255.0, 20.0 / 255.0, 0.72];
const CTL_HOVER: Color = [80.0 / 255.0, 80.0 / 255.0, 80.0 / 255.0, 0.86];
pub const RING: Color = white(0.16);
/// The ring of light around a white or pale pill under the pointer.
pub const HALO: Color = white(0.28);
/// `disabled:opacity-42`
const DISABLED: f32 = 0.42;

const fn rgb(hex: u32) -> Color {
    [
        (hex >> 16 & 0xff) as f32 / 255.0,
        (hex >> 8 & 0xff) as f32 / 255.0,
        (hex & 0xff) as f32 / 255.0,
        1.0,
    ]
}

const fn white(alpha: f32) -> Color {
    [1.0, 1.0, 1.0, alpha]
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn right(&self) -> f32 {
        self.x + self.w
    }

    pub fn bottom(&self) -> f32 {
        self.y + self.h
    }

    pub fn contains(&self, x: f32, y: f32) -> bool {
        x >= self.x && x < self.right() && y >= self.y && y < self.bottom()
    }

    pub fn union(&self, o: &Self) -> Self {
        let (x, y) = (self.x.min(o.x), self.y.min(o.y));
        let (r, b) = (self.right().max(o.right()), self.bottom().max(o.bottom()));
        Self::new(x, y, r - x, b - y)
    }

    pub fn intersects(&self, o: &Self) -> bool {
        self.x < o.right() && o.x < self.right() && self.y < o.bottom() && o.y < self.bottom()
    }

    fn grown(&self, by: f32) -> Self {
        Self::new(
            self.x - by,
            self.y - by,
            self.w + 2.0 * by,
            self.h + 2.0 * by,
        )
    }

    fn center(&self) -> (f32, f32) {
        (self.x + self.w / 2.0, self.y + self.h / 2.0)
    }
}

/// How a text is set, in physical px.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Style {
    pub size: f32,
    pub line: f32,
    pub weight: i32,
    /// Letter spacing.
    pub track: f32,
    /// Digits of one width.
    pub tabular: bool,
    pub lines: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Clone, Debug, PartialEq)]
pub enum Paint {
    /// A pill, or half of one: `left` and `right` say which ends are round.
    Pill {
        rect: Rect,
        fill: Color,
        ring: f32,
        halo: f32,
        left: bool,
        right: bool,
    },
    /// A rounded line in hard-edged parts, each from its share of the width.
    Track {
        rect: Rect,
        parts: Vec<(f32, Color)>,
    },
    Icon {
        icon: Icon,
        rect: Rect,
        color: Color,
        stroke: f32,
        filled: bool,
    },
    Text {
        text: String,
        rect: Rect,
        style: Style,
        align: Align,
        color: Color,
    },
    /// The soft shadow under paper.
    Shadow { rect: Rect, blur: f32, drop: f32 },
    /// The buffering dial, `turn` of a circle on.
    Spinner { rect: Rect, turn: f32 },
}

/// A shape, and the pixels it may touch.
#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    pub bounds: Rect,
    pub paint: Paint,
}

/// A control. `StartOver` is a title's; a live programme's is the page's.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Ctl {
    Back,
    StartOver,
    ChannelUp,
    ChannelDown,
    SkipBack,
    SkipForward,
    Play,
    Seek,
    GoLive,
    Mute,
    Volume,
    Fullscreen,
    Page(PageAsk),
}

#[derive(Clone, Debug, PartialEq)]
pub struct Hit {
    pub ctl: Ctl,
    pub rect: Rect,
    pub name: String,
    pub enabled: bool,
}

/// The seek bar's scale: seconds of the title, or the clock on live TV.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Axis {
    pub line: Rect,
    pub min: f64,
    pub max: f64,
    /// The part that can be gone to.
    pub from: f64,
    pub to: f64,
    pub value: f64,
}

impl Axis {
    pub fn at(&self, x: f32) -> f64 {
        let share = ((x - self.line.x) / self.line.w).clamp(0.0, 1.0);
        self.min + f64::from(share) * (self.max - self.min)
    }

    /// Where a press at `x` goes.
    pub fn target(&self, x: f32) -> f64 {
        self.at(x).max(self.from).min(self.to)
    }

    fn share(&self, v: f64) -> f32 {
        let span = self.max - self.min;
        if span > 0.0 {
            ((v - self.min) / span).clamp(0.0, 1.0) as f32
        } else {
            1.0
        }
    }
}

/// Text as the renderer will set it.
pub trait Measure {
    /// Width on one line.
    fn width(&self, text: &str, style: &Style) -> f32;
    /// Width of the narrowest box that keeps the text in as few lines as
    /// `max` does (`text-wrap: balance`), and how many those are.
    fn balanced(&self, text: &str, style: &Style, max: f32) -> (f32, u32);
}

/// The pointer and what follows from it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Touch {
    pub hover: Option<Ctl>,
    pub x: f32,
    /// The place held on the seek bar, on its axis.
    pub scrub: Option<f64>,
    pub volume_held: bool,
    /// The control whose name tag is out.
    pub tip: Option<Ctl>,
    /// The page is on its way for this.
    pub busy: Option<PageAsk>,
    /// What a key just did, at the top.
    pub readout: Option<String>,
    /// Turn of the buffering dial, 0..1.
    pub spin: f32,
}

pub struct Input<'a> {
    pub info: &'a BarInfo,
    pub state: &'a BarState,
    pub touch: &'a Touch,
    /// The client area, physical px.
    pub size: (f32, f32),
    /// Physical px per CSS px.
    pub dpr: f32,
    /// Unix seconds.
    pub now: f64,
    pub clock: &'a dyn Fn(f64) -> String,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Scene {
    /// Heights of the two strips: from the top, and from the bottom.
    pub top_h: f32,
    pub foot_h: f32,
    /// How much of the foot is only shade fading out.
    pub fade: f32,
    pub top: Vec<Node>,
    pub foot: Vec<Node>,
    pub hits: Vec<Hit>,
    pub seek: Option<Axis>,
    pub volume: Rect,
}

impl Scene {
    pub fn hit(&self, x: f32, y: f32) -> Option<&Hit> {
        self.hits
            .iter()
            .rev()
            .find(|h| h.enabled && h.rect.contains(x, y))
    }
}

/// The level at `x` on the volume slider, whose thumb stays inside it.
pub fn volume_at(slider: Rect, x: f32) -> f64 {
    let thumb = slider.h * THUMB_SHARE;
    let share = (x - slider.x - thumb / 2.0) / (slider.w - thumb).max(1.0);
    f64::from((share.clamp(0.0, 1.0) * 100.0).round())
}

/// The slider's thumb is 1rem in a 1.5rem control.
const THUMB_SHARE: f32 = 1.0 / 1.5;

/// One rem in CSS px: the window's share (`viewportScaleFactor`) times the
/// user's `ui_scale`, rounded as `--ui-scale` is. The rounding counts: it makes
/// the app's first window, 800 px high, just under 50 rem.
fn root_px(w: f32, h: f32, ui_scale: f64) -> f32 {
    const ROOT: f64 = 15.0;
    let rem = if w >= 3000.0 && h >= 1600.0 {
        24.0
    } else {
        let rem = (16.0 + (f64::from(w) - 1440.0) * 0.0045).clamp(16.0, 21.0);
        (rem * 4.0).round() / 4.0
    };
    ((ui_scale * rem / ROOT * 1e4).round() / 1e4 * ROOT) as f32
}

/// How large a title is set for its length (`billScale`).
fn bill_scale(text: &str) -> f32 {
    let wide = |c: char| {
        matches!(c, '\u{1100}'..='\u{115f}' | '\u{2e80}'..='\u{d7ff}' | '\u{f900}'..='\u{faff}'
            | '\u{fe30}'..='\u{fe4f}' | '\u{ff00}'..='\u{ff60}' | '\u{ffe0}'..='\u{ffe6}')
    };
    match text.chars().map(|c| 1 + usize::from(wide(c))).sum() {
        0..15 => 1.0,
        15..28 => 0.86,
        28..44 => 0.7,
        _ => 0.56,
    }
}

/// Scripts with marks above and below their letters: lines further apart.
fn is_tall(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(c, '\u{590}'..='\u{109f}' | '\u{1780}'..='\u{17ff}'
            | '\u{fb1d}'..='\u{fdff}' | '\u{fe70}'..='\u{feff}')
    })
}

/// "1h 28m left"; a clock under a minute.
fn left_text(left: f64, l: &super::BarLabels) -> String {
    if left < 60.0 {
        return l.time_left.replace("{time}", &format_time(left));
    }
    let minutes = (left / 60.0).round() as u64;
    let (h, m) = (minutes / 60, minutes % 60);
    let text = match (h, m) {
        (0, _) => &l.minutes_left,
        (_, 0) => &l.hours_left,
        _ => &l.hours_minutes_left,
    };
    text.replace("{h}", &h.to_string())
        .replace("{m}", &m.to_string())
}

pub fn build(input: &Input, measure: &dyn Measure) -> Scene {
    let (w, h) = input.size;
    let css = (w / input.dpr, h / input.dpr);
    let rem = root_px(css.0, css.1, input.info.ui_scale) * input.dpr;
    let mut b = Builder {
        i: input,
        m: measure,
        rem,
        w,
        h,
        out: Scene::default(),
        in_top: false,
    };
    b.run(css);
    b.out
}

/// How a button is filled.
#[derive(Clone, Copy, PartialEq)]
enum Look {
    Dark,
    On,
    White,
    /// In the pages' shared pill: nothing until the pointer is on it.
    Bare,
}

struct Button<'a> {
    ctl: Ctl,
    rect: Rect,
    look: Look,
    icon: Option<Glyph>,
    text: Option<(&'a str, Style)>,
    /// The icon comes after the text.
    icon_last: bool,
    gap: f32,
    left: bool,
    right: bool,
    name: &'a str,
    enabled: bool,
}

#[derive(Clone, Copy)]
struct Glyph {
    icon: Icon,
    size: f32,
    stroke: f32,
    filled: bool,
    color: Option<Color>,
}

/// Pills with their widths that belong together: one, or Subtitles' two halves.
type Group = Vec<(PageAsk, f32)>;

struct Builder<'a> {
    i: &'a Input<'a>,
    m: &'a dyn Measure,
    rem: f32,
    w: f32,
    h: f32,
    out: Scene,
    in_top: bool,
}

/// The sizes that follow the window (the container queries on `[data-cinema]`).
struct Sizes {
    pill: f32,
    key: f32,
    skip: f32,
    play: f32,
    below: f32,
    fade: f32,
    side: f32,
    bar: f32,
    low: bool,
    /// The window's size in rem.
    vw: f32,
    vh: f32,
}

impl<'a> Builder<'a> {
    fn sizes(&self, css: (f32, f32)) -> Sizes {
        let (vw, vh) = (self.w / self.rem, self.h / self.rem);
        let (mut pill, mut key, mut skip, mut play, mut below, mut fade) =
            (2.75, 3.25, 4.75, 4.5, 2.75, 8.0);
        if vh < 50.0 {
            (key, play, below, fade) = (3.0, 4.0, 1.75, 7.0);
        }
        if vw < 48.0 {
            (key, skip, play, below) = (2.9375, 4.125, 4.0, 1.25);
        }
        if vh < 37.0 {
            (pill, key, skip, play, below, fade) = (2.5, 2.75, 4.25, 3.5, 1.0, 5.0);
        }
        let side = if css.0 >= 640.0 {
            (0.045 * vw).clamp(2.0, 7.0)
        } else {
            1.25
        };
        let bar = if css.0 < 640.0 {
            4.25
        } else if css.1 < 820.0 {
            5.0
        } else {
            5.375
        };
        let r = self.rem;
        Sizes {
            pill: pill * r,
            key: key * r,
            skip: skip * r,
            play: play * r,
            below: below * r,
            fade: fade * r,
            side: side * r,
            bar: bar * r,
            low: vh < 31.0,
            vw,
            vh,
        }
    }

    fn run(&mut self, css: (f32, f32)) {
        let s = self.sizes(css);
        self.in_top = true;
        self.top(&s);
        self.in_top = false;
        self.foot(&s, css);
        self.tip();
        self.out.top_h = self.out.top_h.ceil().min(self.h);
        self.out.foot_h = self.out.foot_h.ceil().min(self.h);
    }

    // ---- Text styles -------------------------------------------------------

    fn style(&self, size: f32, line: f32, weight: i32) -> Style {
        Style {
            size: size * self.rem,
            line: line * self.rem,
            weight,
            // html's own spacing.
            track: -0.006 * self.rem,
            tabular: false,
            lines: 1,
        }
    }

    /// `text-ui`
    fn ui(&self, weight: i32) -> Style {
        self.style(0.9375, 1.25, weight)
    }

    /// `text-sm font-semibold`
    fn small(&self) -> Style {
        self.style(0.875, 1.25, 600)
    }

    /// What a control over the picture says.
    fn word(&self) -> Style {
        let ui = self.ui(600);
        Style {
            track: -0.012 * ui.size,
            ..ui
        }
    }

    // ---- Shapes ------------------------------------------------------------

    fn push(&mut self, bounds: Rect, paint: Paint) {
        // One more for what antialiasing spreads.
        let bounds = bounds.grown(1.0);
        let node = Node { bounds, paint };
        if self.in_top {
            self.out.top.push(node);
        } else {
            self.out.foot.push(node);
        }
    }

    fn text(&mut self, text: &str, rect: Rect, style: Style, align: Align, color: Color) {
        // Room for letters that lean out of their box, and for tails.
        let bounds = rect.grown(style.size * 0.35);
        let paint = Paint::Text {
            text: text.to_owned(),
            rect,
            style,
            align,
            color,
        };
        self.push(bounds, paint);
    }

    fn pill(&mut self, rect: Rect, fill: Color, ring: bool) {
        let ring = if ring { self.i.dpr } else { 0.0 };
        self.push(
            rect,
            Paint::Pill {
                rect,
                fill,
                ring,
                halo: 0.0,
                left: true,
                right: true,
            },
        );
    }

    /// White paper with dark text: a name tag, a time.
    fn paper(&mut self, rect: Rect, text: &str, style: Style) {
        let (blur, drop) = (self.rem, 0.25 * self.rem);
        self.push(rect.grown(blur + drop), Paint::Shadow { rect, blur, drop });
        self.pill(rect, WHITE, false);
        self.text(text, line_in(rect, style.line), style, Align::Center, DARK);
    }

    /// Where something `w` wide that starts at `x` goes: the other way round
    /// in a right-to-left language.
    fn side(&self, x: f32, w: f32) -> f32 {
        if self.i.info.rtl {
            self.w - x - w
        } else {
            x
        }
    }

    /// The alignment of the line's start.
    fn start(&self) -> Align {
        if self.i.info.rtl {
            Align::Right
        } else {
            Align::Left
        }
    }

    fn glyph(&self, icon: Icon, size: f32) -> Glyph {
        // Lucide's px are fifteenths of a rem (DS-ICON-SCALE).
        Glyph {
            icon,
            size: size / 15.0 * self.rem,
            stroke: 2.25,
            filled: false,
            color: None,
        }
    }

    fn hovered(&self, ctl: Ctl) -> bool {
        self.i.touch.hover == Some(ctl)
    }

    fn button(&mut self, b: Button) {
        let r = b.rect;
        let busy = matches!(b.ctl, Ctl::Page(ask) if self.i.touch.busy == Some(ask));
        let look = if busy { Look::On } else { b.look };
        let hover = b.enabled && !busy && self.hovered(b.ctl);
        let accent = rgb(self.i.info.accent);
        let (mut fill, mut ink) = match look {
            Look::Dark if hover => (CTL_HOVER, WHITE),
            Look::Dark => (CTL, WHITE),
            Look::On => (PALE, INK),
            Look::White => (accent, on_color(accent)),
            Look::Bare if hover => (white(0.10), WHITE),
            Look::Bare => (white(0.0), MUTED),
        };
        if !b.enabled {
            fill[3] *= DISABLED;
            ink[3] *= DISABLED;
        }
        let solid = matches!(look, Look::On | Look::White);
        let halo = if solid && hover { 0.25 * self.rem } else { 0.0 };
        if fill[3] > 0.0 {
            self.push(
                r.grown(halo),
                Paint::Pill {
                    rect: r,
                    fill,
                    ring: if look == Look::Dark { self.i.dpr } else { 0.0 },
                    halo,
                    left: b.left,
                    right: b.right,
                },
            );
        }
        let text_w = b.text.map_or(0.0, |(t, s)| self.m.width(t, &s));
        let icon_w = b.icon.map_or(0.0, |g| g.size);
        let gap = if b.icon.is_some() && b.text.is_some() {
            b.gap
        } else {
            0.0
        };
        let x = r.x + (r.w - icon_w - gap - text_w) / 2.0;
        let (icon_x, text_x) = if b.icon_last {
            (x + text_w + gap, x)
        } else {
            (x, x + icon_w + gap)
        };
        if let Some(g) = b.icon {
            let rect = Rect::new(icon_x, r.y + (r.h - g.size) / 2.0, g.size, g.size);
            let mut color = g.color.filter(|_| !solid).unwrap_or(ink);
            color[3] = ink[3];
            self.push(
                rect,
                Paint::Icon {
                    icon: g.icon,
                    rect,
                    color,
                    stroke: g.stroke / 24.0 * g.size,
                    filled: g.filled,
                },
            );
        }
        if let Some((text, style)) = b.text {
            let rect = Rect::new(text_x, r.y + (r.h - style.line) / 2.0, text_w, style.line);
            self.text(text, rect, style, Align::Left, ink);
        }
        self.out.hits.push(Hit {
            ctl: b.ctl,
            rect: r,
            name: b.name.to_owned(),
            enabled: b.enabled && !busy,
        });
    }

    /// A round key with an icon alone.
    fn key(&mut self, ctl: Ctl, rect: Rect, glyph: Glyph, name: &str, look: Look, enabled: bool) {
        self.button(Button {
            ctl,
            rect,
            look,
            icon: Some(glyph),
            text: None,
            icon_last: false,
            gap: 0.0,
            left: true,
            right: true,
            name,
            enabled,
        });
    }

    fn page_look(&self, ask: PageAsk) -> (Look, bool) {
        let info = self.i.info;
        let look = if info.on.contains(&ask) {
            Look::On
        } else {
            Look::Dark
        };
        (look, !info.disabled.contains(&ask))
    }

    // ---- The top -----------------------------------------------------------

    /// Back, and the two pages one leaves a picture for.
    fn top(&mut self, s: &Sizes) {
        let r = self.rem;
        let info = self.i.info;
        self.out.top_h = (9.0 * r).max(s.bar);
        let word = self.word();
        // Its own weight, but the page's spacing.
        let back_style = self.ui(600);
        let quiet = self.ui(500);
        let h = 3.25 * r;
        let y = (s.bar - h) / 2.0;
        let icon = 20.0 / 15.0 * r;
        let back = info.labels.back.as_str();
        let back_w = (1.125 + 1.375 + 0.625) * r + icon + self.m.width(back, &back_style);

        let parts: Vec<(PageAsk, f32)> = [PageAsk::Guide, PageAsk::Search]
            .into_iter()
            .filter(|ask| info.pages.contains(ask))
            .map(|ask| {
                let text = self.m.width(info.labels.page(ask), &quiet);
                let icon = if ask == PageAsk::Search {
                    (18.0 / 15.0 + 0.5) * r
                } else {
                    0.0
                };
                (ask, 2.25 * r + icon + text)
            })
            .collect();
        let pad = 0.3125 * r;
        let nav_w = parts.iter().map(|p| p.1).sum::<f32>() + 2.0 * pad;
        let gap = 0.625 * r;
        let total = back_w + if parts.is_empty() { 0.0 } else { gap + nav_w };
        let mut x = (self.w - total) / 2.0;

        let rect = snap(Rect::new(self.side(x, back_w), y, back_w, h));
        // Wider at its end than at its start, so the pair sits off the middle.
        self.button(Button {
            ctl: Ctl::Back,
            rect,
            look: Look::Dark,
            icon: None,
            text: None,
            icon_last: false,
            gap: 0.0,
            left: true,
            right: true,
            name: back,
            enabled: true,
        });
        let text_w = self.m.width(back, &back_style);
        let ix = self.side(x + 1.125 * r, icon);
        let irect = Rect::new(ix, y + (h - icon) / 2.0, icon, icon);
        let chevron = if info.rtl {
            Icon::ChevronRight
        } else {
            Icon::ChevronLeft
        };
        self.push(
            irect,
            Paint::Icon {
                icon: chevron,
                rect: irect,
                color: WHITE,
                stroke: 2.25 / 24.0 * icon,
                filled: false,
            },
        );
        let tx = self.side(x + 1.125 * r + icon + gap, text_w);
        let trect = Rect::new(tx, y + (h - back_style.line) / 2.0, text_w, back_style.line);
        self.text(back, trect, back_style, Align::Left, WHITE);
        x += back_w + gap;

        if !parts.is_empty() {
            let nav = snap(Rect::new(self.side(x, nav_w), y, nav_w, h));
            let over = parts.iter().any(|(ask, _)| self.hovered(Ctl::Page(*ask)));
            self.pill(nav, if over { CTL_HOVER } else { CTL }, true);
            x += pad;
            for (ask, w) in parts {
                let name = info.labels.page(ask);
                let icon = (ask == PageAsk::Search).then(|| self.glyph(Icon::Search, 18.0));
                self.button(Button {
                    ctl: Ctl::Page(ask),
                    rect: Rect::new(self.side(x, w), y + pad, w, h - 2.0 * pad),
                    look: Look::Bare,
                    icon,
                    text: Some((name, quiet)),
                    icon_last: info.rtl,
                    gap: 0.5 * r,
                    left: true,
                    right: true,
                    name,
                    enabled: true,
                });
                x += w;
            }
        }
        self.readout(s, word);
    }

    /// What a key just did, or that the stream is waiting for data.
    fn readout(&mut self, s: &Sizes, style: Style) {
        let touch = self.i.touch;
        let (text, waiting) = match &touch.readout {
            Some(text) => (text.as_str(), false),
            None if self.i.state.buffering => (self.i.info.labels.buffering.as_str(), true),
            None => return,
        };
        let style = Style {
            tabular: true,
            ..style
        };
        let r = self.rem;
        let w = self.m.width(text, &style);
        let x = self.w - s.side - w;
        let rect = Rect::new(self.side(x, w), (s.bar - style.line) / 2.0, w, style.line);
        self.text(
            text,
            rect,
            style,
            Align::Left,
            if waiting { MUTED } else { WHITE },
        );
        if waiting {
            let d = 0.875 * r;
            let x = self.side(x - 0.375 * r - d, d);
            let rect = Rect::new(x, (s.bar - d) / 2.0, d, d);
            let turn = touch.spin;
            self.push(rect, Paint::Spinner { rect, turn });
        }
    }

    // ---- The foot ----------------------------------------------------------

    fn foot(&mut self, s: &Sizes, css: (f32, f32)) {
        let r = self.rem;
        let keys_top = self.keys(s);
        let (above, under) = if s.low {
            (0.25, 0.25)
        } else if s.vw < 48.0 {
            (0.75, 0.5)
        } else {
            (1.125, 0.875)
        };
        let line_h = 2.5 * r;
        let line_y = keys_top - under * r - line_h;
        self.scrub(s, line_y, line_h);
        let head_bottom = line_y - above * r;
        let head_h = self.head(s, css, head_bottom);
        self.out.fade = s.fade;
        self.out.foot_h = self.h - head_bottom + head_h + s.fade;
    }

    /// The pills of the item, in the page's order. Subtitles are two halves
    /// when there is a track to turn on.
    fn actions(&self) -> Vec<Group> {
        let info = self.i.info;
        let r = self.rem;
        let word = self.word();
        let split = info.pages.contains(&PageAsk::Captions);
        let mut out = Vec::new();
        for &ask in &info.pages {
            use PageAsk::*;
            let icon = (18.0 / 15.0) * r;
            let text = self.m.width(self.pill_name(ask), &word);
            let w = 2.25 * r + icon + 0.5 * r + text;
            match ask {
                Captions => out.push(vec![(Captions, w - 0.25 * r), (Sound, 2.625 * r)]),
                Sound if split => {}
                Channels | Next | Episodes | Similar | Sound | Record | Favorite | MyList => {
                    out.push(vec![(ask, w)]);
                }
                _ => {}
            }
        }
        out
    }

    /// The word on a pill. Without a track to turn on, the Subtitles pill
    /// opens the sound panel but keeps its name.
    fn pill_name(&self, ask: PageAsk) -> &'a str {
        let ask = if ask == PageAsk::Sound {
            PageAsk::Captions
        } else {
            ask
        };
        self.i.info.labels.page(ask)
    }

    fn action(&mut self, ask: PageAsk, rect: Rect, half: Option<bool>, short: bool) {
        use PageAsk::*;
        let info = self.i.info;
        let on = info.on.contains(&ask);
        let mut glyph = self.glyph(
            match ask {
                Channels => Icon::Rows,
                Next => Icon::Clock,
                Episodes => Icon::Clapperboard,
                Similar => Icon::Film,
                Record => Icon::CircleDot,
                Favorite => Icon::Heart,
                MyList if on => Icon::BookmarkCheck,
                MyList => Icon::BookmarkPlus,
                Captions if !on => Icon::CaptionsOff,
                _ => Icon::Captions,
            },
            18.0,
        );
        glyph.filled = ask == Favorite && on;
        if ask == Record {
            glyph.color = Some(LIVE);
        }
        let (mut look, enabled) = self.page_look(ask);
        let mut name = self.pill_name(ask);
        let word = self.word();
        let mut text = (!short).then_some((name, word));
        // The second half: the arrow to the choices, pale with the first.
        if half == Some(false) {
            glyph.icon = Icon::ChevronUp;
            glyph.stroke = 2.5;
            text = None;
            name = info.labels.page(ask);
            if info.on.contains(&Captions) {
                look = Look::On;
            }
        }
        let first = half.is_none_or(|first| first);
        let second = half.is_none_or(|first| !first);
        let gap = 0.5 * self.rem;
        self.button(Button {
            ctl: Ctl::Page(ask),
            rect,
            look,
            icon: Some(glyph),
            text,
            icon_last: info.rtl,
            gap,
            left: if info.rtl { second } else { first },
            right: if info.rtl { first } else { second },
            name,
            enabled,
        });
    }

    /// What is on and what can be done with it, standing on `bottom`. Returns
    /// the height.
    fn head(&mut self, s: &Sizes, css: (f32, f32), bottom: f32) -> f32 {
        let r = self.rem;
        let inner = self.w - 2.0 * s.side;
        let gap = 0.5 * r;
        let seam = (self.i.dpr).max(1.0);
        let stacked = !s.low && s.vw < 64.0;
        let one_line = s.low || s.vw < 48.0;

        let room = if s.low {
            0.64 * inner
        } else if stacked {
            inner
        } else {
            inner.min(46.0 * r)
        };
        // The pills in rows. Where the page would scroll a single line of them
        // sideways, they leave their words to the name tags instead.
        let mut groups = self.actions();
        let wide = |group: &[(PageAsk, f32)]| {
            group.iter().map(|p| p.1).sum::<f32>() + seam * (group.len() - 1) as f32
        };
        let line: f32 = groups.iter().map(|g| wide(g) + gap).sum::<f32>() - gap;
        let short = one_line && line > room;
        if short {
            for pill in groups.iter_mut().flatten() {
                pill.1 = s.pill;
            }
        }
        let mut rows: Vec<(f32, Vec<Group>)> = Vec::new();
        for group in groups {
            let w = wide(&group);
            match rows.last_mut() {
                Some((used, row)) if *used + gap + w <= room => {
                    *used += gap + w;
                    row.push(group);
                }
                _ => rows.push((w, vec![group])),
            }
        }
        let actions_w = rows.iter().map(|x| x.0).fold(0.0, f32::max);
        let actions_h = match rows.len() {
            0 => 0.0,
            n => n as f32 * s.pill + (n - 1) as f32 * gap,
        };

        let head_gap = if s.low { 1.0 } else { 2.0 } * r;
        let words_max = if s.low { 26.0 } else { 44.0 } * r;
        let words_w = if stacked || rows.is_empty() {
            inner
        } else {
            inner - head_gap - actions_w
        }
        .min(words_max)
        .max(1.0);

        let words_h = self.words_height(s, css, words_w);
        let height = if stacked {
            words_h + if rows.is_empty() { 0.0 } else { r + actions_h }
        } else {
            words_h.max(actions_h)
        };
        let top = bottom - height;
        let words_y = if stacked {
            top
        } else if s.low {
            top + (height - words_h) / 2.0
        } else {
            bottom - words_h
        };
        self.words(s, css, words_w, words_y);

        let mut y = if s.low {
            top + (height - actions_h) / 2.0
        } else {
            bottom - actions_h
        };
        for (used, row) in rows {
            let mut x = if stacked {
                s.side
            } else {
                self.w - s.side - used
            };
            for group in row {
                let n = group.len();
                for (i, (ask, w)) in group.into_iter().enumerate() {
                    let rect = snap(Rect::new(self.side(x, w), y, w, s.pill));
                    self.action(ask, rect, (n > 1).then_some(i == 0), short);
                    x += w + if i + 1 < n { seam } else { gap };
                }
            }
            y += s.pill + gap;
        }
        height
    }

    fn title_style(&self, s: &Sizes, css: (f32, f32)) -> Style {
        let title = &self.i.info.title;
        let r = self.rem;
        let size = if css.0 <= 720.0 {
            2.375 * r
        } else {
            (4.75 * r).min(0.056 * self.w).min(0.105 * self.h)
        };
        let scale = if s.low { 0.42 } else { 0.62 };
        let size = (size * scale * bill_scale(title)).max(1.1875 * r);
        let tall = is_tall(title);
        Style {
            size,
            line: size * if tall { 1.2 } else { 0.99 },
            weight: 700,
            track: if tall { 0.0 } else { -0.042 * size },
            tabular: false,
            lines: if s.low { 1 } else { 3 },
        }
    }

    fn title_lines(&self, s: &Sizes, css: (f32, f32), w: f32) -> (Style, f32, u32) {
        let style = self.title_style(s, css);
        if s.low {
            return (style, w, 1);
        }
        let (balanced, lines) = self.m.balanced(&self.i.info.title, &style, w);
        // Past three lines it is cut short, and every line is as full as it gets.
        if lines > style.lines {
            (style, w, style.lines)
        } else {
            (style, balanced, lines)
        }
    }

    /// In a low window: the channel and its line, or the quiet one, together.
    fn low_line(&self) -> Option<String> {
        let info = self.i.info;
        let line = info.subtitle.as_ref().or(info.next.as_ref())?;
        Some(match &info.channel {
            Some(channel) => format!("{channel}, {line}"),
            None => line.clone(),
        })
    }

    fn words_height(&self, s: &Sizes, css: (f32, f32), w: f32) -> f32 {
        let r = self.rem;
        let info = self.i.info;
        let (style, _, lines) = self.title_lines(s, css, w);
        let title = lines as f32 * style.line;
        if s.low {
            let line = if self.low_line().is_some() {
                (0.625 - 0.5 + 1.25) * r
            } else {
                0.0
            };
            return title + line;
        }
        let over = if info.channel.is_some() || info.number.is_some() {
            (1.25 + 0.625) * r
        } else {
            0.0
        };
        let rows = self.under(w).len() as f32;
        let under = rows * 1.5 * r + (rows - 1.0).max(0.0) * 0.125 * r;
        over + title + 0.625 * r + under
    }

    /// The lines under the title: the bold one and the quiet one side by side
    /// where they fit, else one under the other.
    fn under(&self, w: f32) -> Vec<Vec<(&'a str, Style, Color, f32)>> {
        let info = self.i.info;
        let r = self.rem;
        let mut out: Vec<Vec<(&str, Style, Color, f32)>> = Vec::new();
        let bold = info.subtitle.as_deref().map(|t| (t, 600, WHITE));
        let quiet = info.next.as_deref().map(|t| (t, 400, MUTED));
        for (text, weight, color) in [bold, quiet].into_iter().flatten() {
            let style = self.style(0.9375, 1.5, weight);
            let need = self.m.width(text, &style).ceil().min(w);
            match out.last_mut() {
                Some(row) if row[0].3 + r + need <= w => row.push((text, style, color, need)),
                _ => out.push(vec![(text, style, color, need)]),
            }
        }
        out
    }

    fn words(&mut self, s: &Sizes, css: (f32, f32), w: f32, y: f32) {
        let r = self.rem;
        let info = self.i.info;
        let start = self.start();
        let mut y = y;
        if !s.low && (info.channel.is_some() || info.number.is_some()) {
            let mut x = s.side;
            let channel = info.channel.as_deref().map(|t| (t, 600, WHITE));
            let number = info.number.as_deref().map(|t| (t, 500, MUTED));
            for (text, weight, color) in [channel, number].into_iter().flatten() {
                let style = Style {
                    tabular: true,
                    ..self.ui(weight)
                };
                let need = self.m.width(text, &style).ceil().min(s.side + w - x);
                if need > 0.0 {
                    let rect = Rect::new(self.side(x, need), y, need, style.line);
                    self.text(text, rect, style, start, color);
                }
                x += need + 0.75 * r;
            }
            y += (1.25 + 0.625) * r;
        }
        let (style, balanced, lines) = self.title_lines(s, css, w);
        let title_h = lines as f32 * style.line;
        let balanced = balanced.ceil();
        let rect = Rect::new(self.side(s.side, balanced), y, balanced, title_h);
        self.text(&info.title, rect, style, start, WHITE);
        y += title_h + 0.625 * r;
        if s.low {
            if let Some(line) = self.low_line() {
                let style = self.style(0.875, 1.25, 400);
                let rect = Rect::new(self.side(s.side, w), y - 0.5 * r, w, style.line);
                self.text(&line, rect, style, start, MUTED);
            }
            return;
        }
        for row in self.under(w) {
            let mut x = s.side;
            for (text, style, color, need) in row {
                let rect = Rect::new(self.side(x, need), y, need, style.line);
                self.text(text, rect, style, start, color);
                x += need + r;
            }
            y += (1.5 + 0.125) * r;
        }
    }

    // ---- The line ----------------------------------------------------------

    fn scrub(&mut self, s: &Sizes, y: f32, h: f32) {
        if self.i.info.is_live {
            self.live_line(s, y, h);
        } else {
            self.title_line(s, y, h);
        }
    }

    fn time_style(&self) -> Style {
        Style {
            tabular: true,
            ..self.ui(500)
        }
    }

    /// The least a time takes, so the line keeps its length as time passes.
    fn time_width(&self, text: &str) -> f32 {
        self.m
            .width(text, &self.time_style())
            .ceil()
            .max(4.5 * self.rem)
    }

    fn time(&mut self, text: &str, x: f32, y: f32, h: f32, align: Align, color: Color) -> f32 {
        let style = self.time_style();
        let w = self.time_width(text);
        self.text(
            text,
            line_in(Rect::new(x, y, w, h), style.line),
            style,
            align,
            color,
        );
        w
    }

    fn title_line(&mut self, s: &Sizes, y: f32, h: f32) {
        let r = self.rem;
        let (info, state) = (self.i.info, self.i.state);
        let gap = if s.vw < 48.0 { 0.75 } else { 1.0 } * r;
        let length = state.length();
        let value = self.i.touch.scrub.unwrap_or(state.time);
        let x = s.side + self.time(&format_time(value), s.side, y, h, Align::Left, WHITE) + gap;
        let mut end = self.w - s.side;
        if let Some(length) = length {
            let text = left_text((length - value).max(0.0), &info.labels);
            let w = self.time_width(&text);
            self.time(&text, end - w, y, h, Align::Right, WHITE);
            end -= w + gap;
        }
        let line = Rect::new(x, y, (end - x).max(1.0), h);
        let Some(length) = length else {
            self.track(line, vec![], 0.0, false);
            return;
        };
        let axis = Axis {
            line,
            min: 0.0,
            max: length,
            from: 0.0,
            to: length,
            value,
        };
        self.seek(axis, vec![], &|v| format_time(v));
    }

    /// Live TV on the clock: the programme from its start to its end, how far
    /// it has aired, and the part of it the stream can go back to.
    fn live_line(&mut self, s: &Sizes, y: f32, h: f32) {
        let r = self.rem;
        let (info, state) = (self.i.info, self.i.state);
        let labels = &info.labels;
        let gap = if s.vw < 48.0 { 0.75 } else { 1.0 } * r;
        let now = self.i.now;
        let clock = self.i.clock;
        let rewind = state.rewind();
        let reach = rewind.map_or(now, |(start, end)| now - (end - start));
        let from = info.programme.map_or(now, |p| p.0).min(reach);
        let to = info.programme.map_or(now, |p| p.1).max(now);
        let behind = state.behind_live();
        let value = self.i.touch.scrub.unwrap_or(now - behind.unwrap_or(0.0));

        let mut x = s.side;
        let mut end = self.w - s.side;
        // From the end: the live mark or the way back to it, then the time.
        if let Some(behind) = behind {
            let word = self.small();
            let name = labels.go_live.as_str();
            let dot = 0.5 * r;
            let text_w = self.m.width(name, &word);
            let w = 1.75 * r + dot + 0.5 * r + text_w;
            let ph = 2.25 * r;
            let rect = snap(Rect::new(end - w, y + (h - ph) / 2.0, w, ph));
            self.button(Button {
                ctl: Ctl::GoLive,
                rect,
                look: Look::White,
                icon: None,
                text: None,
                icon_last: false,
                gap: 0.0,
                left: true,
                right: true,
                name,
                enabled: true,
            });
            // Its words run their own way, the dot before them.
            let (dx, tx) = if info.rtl {
                (rect.right() - 0.875 * r - dot, rect.x + 0.875 * r)
            } else {
                (rect.x + 0.875 * r, rect.x + 0.875 * r + dot + 0.5 * r)
            };
            self.pill(
                Rect::new(dx, y + (h - dot) / 2.0, dot, dot),
                LIVE_DOT_ON_WHITE,
                false,
            );
            let ink = on_color(rgb(info.accent));
            let trect = line_in(Rect::new(tx, rect.y, text_w, ph), word.line);
            self.text(name, trect, word, Align::Left, ink);
            end -= w + r;

            let style = self.time_style();
            let text = format!("-{}", format_time(behind));
            let w = self.m.width(&text, &style).ceil();
            let rect = line_in(Rect::new(end - w, y, w, h), style.line);
            self.text(&text, rect, style, Align::Right, MUTED);
            end -= w + gap;
        } else {
            let word = self.small();
            let dot = 0.5 * r;
            let text_w = self.m.width(&labels.live, &word);
            let on_air = !state.paused && !state.buffering;
            let (mark, ink) = if on_air {
                (LIVE_DOT, WHITE)
            } else {
                (white(0.45), MUTED)
            };
            end -= 0.5 * r + text_w;
            let rect = line_in(Rect::new(end, y, text_w, h), word.line);
            self.text(&labels.live, rect, word, Align::Left, ink);
            end -= 0.5 * r + dot;
            self.pill(Rect::new(end, y + (h - dot) / 2.0, dot, dot), mark, false);
            end -= (0.5 + 0.25) * r + gap;
        }
        let measured = from < to;
        if measured {
            x += self.time(&clock(from), x, y, h, Align::Left, WHITE) + gap;
            let text = if info.programme.is_some() {
                clock(to)
            } else {
                labels.now.clone()
            };
            let w = self.time_width(&text);
            self.time(&text, end - w, y, h, Align::Right, WHITE);
            end -= w + gap;
        }
        let axis = Axis {
            line: Rect::new(x, y, (end - x).max(1.0), h),
            min: from,
            max: to,
            from: reach,
            to: now,
            value,
        };
        let aired = axis.share(now);
        if rewind.is_none() {
            self.track(axis.line, vec![], if measured { aired } else { 1.0 }, false);
            return;
        }
        let spans = vec![(0.0, aired, 0.24), (axis.share(reach), aired, 0.36)];
        let live = labels.live.clone();
        self.seek(axis, spans, &|v| {
            if v >= now {
                live.clone()
            } else {
                clock(v)
            }
        });
    }

    /// The line itself: `spans` are lighter parts (from, to, white's share).
    fn track(&mut self, line: Rect, spans: Vec<(f32, f32, f32)>, value: f32, grown: bool) {
        let r = self.rem;
        let h = (if grown { 0.75 } else { 0.5 } * r).round();
        let rect = snap(Rect::new(line.x, line.y + (line.h - h) / 2.0, line.w, h));
        let accent = rgb(self.i.info.accent);
        let mut edges = vec![0.0, value];
        edges.extend(spans.iter().flat_map(|s| [s.0, s.1]));
        edges.retain(|e| (0.0..1.0).contains(e));
        edges.sort_by(f32::total_cmp);
        edges.dedup();
        let parts = edges
            .into_iter()
            .map(|e| {
                if e < value {
                    return (e, accent);
                }
                let clear = spans
                    .iter()
                    .filter(|s| e >= s.0 && e < s.1)
                    .fold(1.0 - 0.24, |c, s| c * (1.0 - s.2));
                (e, white(1.0 - clear))
            })
            .collect();
        self.push(rect, Paint::Track { rect, parts });
    }

    /// A line to aim at, with its thumb and the time under the pointer.
    fn seek(&mut self, axis: Axis, spans: Vec<(f32, f32, f32)>, label: &dyn Fn(f64) -> String) {
        let r = self.rem;
        let line = axis.line;
        let held = self.i.touch.scrub.is_some();
        let over = held || self.hovered(Ctl::Seek);
        let value = axis.share(axis.value);
        self.track(line, spans, value, over);
        self.thumb(
            (line.x + line.w * value, line.y + line.h / 2.0),
            1.25 * r * if over { 1.25 } else { 1.0 },
            rgb(self.i.info.accent),
        );
        if over {
            let style = Style {
                tabular: true,
                ..self.small()
            };
            let x = self.i.touch.x.clamp(line.x, line.right());
            let text = label(axis.at(x));
            let w = self.m.width(&text, &style).ceil() + 1.5 * r;
            // Half the widest label, so it never leaves the line.
            let half = (36.0 * self.i.dpr).min(line.w / 2.0);
            let x = x.clamp(line.x + half, line.right() - half);
            let h = 1.75 * r;
            let rect = Rect::new(x - w / 2.0, line.y + 0.25 * r - h, w, h);
            self.paper(snap(rect), &text, style);
        }
        self.out.hits.push(Hit {
            ctl: Ctl::Seek,
            rect: line,
            name: self.i.info.labels.seek.clone(),
            enabled: true,
        });
        self.out.seek = Some(axis);
    }

    fn thumb(&mut self, (x, y): (f32, f32), d: f32, color: Color) {
        let rect = Rect::new(x - d / 2.0, y - d / 2.0, d, d);
        let (blur, drop) = (0.25 * self.rem, 0.0625 * self.rem);
        self.push(rect.grown(blur + drop), Paint::Shadow { rect, blur, drop });
        self.pill(rect, color, false);
    }

    // ---- The keys ----------------------------------------------------------

    /// The keys along the bottom. Returns their top.
    fn keys(&mut self, s: &Sizes) -> f32 {
        let r = self.rem;
        let info = self.i.info;
        let has = |ask: PageAsk| info.pages.contains(&ask);
        let phone = !s.low && s.vw < 48.0;
        let small_gap = if s.low || (phone && s.vh < 46.0) {
            0.5
        } else {
            0.625
        } * r;
        let grid_gap = if s.low {
            0.5 * r
        } else if phone {
            small_gap
        } else {
            r
        };
        let bottom = self.h - s.below;

        // The start: from the beginning again, and the channel before.
        let short = s.vw < 64.0 && s.vh < 46.0;
        let word = self.word();
        let native_start =
            !info.is_live && self.i.state.length().is_some() && !self.i.state.ended(false);
        let mut start: Vec<(Ctl, Icon, &str, f32)> = Vec::new();
        if native_start || self.start_in_reach().is_some() {
            start.push((
                Ctl::StartOver,
                Icon::RotateCcw,
                info.labels.start_over.as_str(),
                0.0,
            ));
        } else if has(PageAsk::StartOver) {
            start.push((
                Ctl::Page(PageAsk::StartOver),
                Icon::RotateCcw,
                info.labels.page(PageAsk::StartOver),
                0.0,
            ));
        }
        if has(PageAsk::LastChannel) {
            start.push((
                Ctl::Page(PageAsk::LastChannel),
                Icon::ArrowLeftRight,
                info.labels.page(PageAsk::LastChannel),
                0.0,
            ));
        }
        for item in &mut start {
            item.3 = if short {
                s.key
            } else {
                (2.25 + 18.0 / 15.0 + 0.5) * r + self.m.width(item.2, &word)
            };
        }
        let spread = |n: usize| small_gap * n.saturating_sub(1) as f32;
        let start_w = start.iter().map(|x| x.3).sum::<f32>() + spread(start.len());

        // The end: volume, the small player, More, full screen.
        let wide_volume = s.vw >= 74.0;
        let out = wide_volume
            || self.i.touch.volume_held
            || matches!(self.i.touch.hover, Some(Ctl::Mute | Ctl::Volume));
        let (before, after) = if wide_volume {
            (0.625 * r, 0.75 * r)
        } else {
            (0.625 * r, 0.25 * r)
        };
        let slider_w = 6.5 * r;
        let volume_w = s.key + if out { before + slider_w + after } else { 0.0 };
        let ends: Vec<PageAsk> = [PageAsk::Pip, PageAsk::More]
            .into_iter()
            .filter(|ask| has(*ask))
            .collect();
        let end_w = volume_w + (ends.len() + 1) as f32 * (s.key + small_gap);

        // The middle, which is a transport: left to right in every language.
        let middle_gap = if s.low || s.vw < 48.0 { 0.5 } else { 0.75 } * r;
        let zaps = info.can_zap;
        let queue = has(PageAsk::PreviousItem) || has(PageAsk::NextItem);
        let side_keys = if zaps || queue { 2.0 } else { 0.0 };
        let middle_w = side_keys * (s.key + middle_gap) + 2.0 * (s.skip + middle_gap) + s.play;

        let inner = self.w - 2.0 * s.side;
        // Three columns, or the middle on a row of its own where the window or
        // a language's words leave it no room between the ends.
        let columns = start_w + middle_w + end_w + 2.0 * grid_gap;
        let one_row = (s.low || s.vw >= 64.0) && columns <= inner;
        let (middle_x, row_y, row_h, top) = if one_row {
            let row_h = s.play;
            let centered = (self.w - middle_w) / 2.0;
            let least = s.side + start_w + if start.is_empty() { 0.0 } else { grid_gap };
            let most = self.w - s.side - end_w - grid_gap - middle_w;
            let x = if s.vw >= 74.0 && !s.low {
                centered.min(most).max(least)
            } else {
                // In the room between the two ends.
                ((least + most) / 2.0).max(least)
            };
            (x, bottom - row_h, row_h, bottom - row_h)
        } else {
            // On a phone's width the start and the end part too when they must.
            let fits = start_w + end_w + grid_gap <= inner || start.is_empty();
            let under = if fits { s.key } else { 2.0 * s.key + grid_gap };
            let top = bottom - under - grid_gap - s.play;
            ((self.w - middle_w) / 2.0, bottom - s.key, s.key, top)
        };
        let middle_x = if one_row {
            self.side(middle_x, middle_w)
        } else {
            middle_x
        };
        self.middle(s, middle_x, top, middle_gap, zaps, queue);

        let centered = phone && !one_row;
        let split_rows = !one_row && start_w + end_w + grid_gap > inner && !start.is_empty();
        let start_x = match (centered, split_rows) {
            (true, true) => (self.w - start_w) / 2.0,
            (true, false) => {
                let gap = if start.is_empty() { 0.0 } else { grid_gap };
                (self.w - start_w - gap - end_w) / 2.0
            }
            _ => s.side,
        };
        let start_y = if split_rows {
            row_y - s.key - grid_gap
        } else {
            row_y
        };
        let mut x = start_x;
        for (ctl, icon, name, w) in start {
            let h = if short { s.key } else { s.pill };
            let rect = snap(Rect::new(
                self.side(x, w),
                start_y + (row_h - h) / 2.0,
                w,
                h,
            ));
            let (look, enabled) = match ctl {
                Ctl::Page(ask) => self.page_look(ask),
                _ => (Look::Dark, true),
            };
            let glyph = self.glyph(icon, 18.0);
            self.button(Button {
                ctl,
                rect,
                look,
                icon: Some(glyph),
                text: (!short).then_some((name, word)),
                icon_last: info.rtl,
                gap: 0.5 * r,
                left: true,
                right: true,
                name,
                enabled,
            });
            x += w + small_gap;
        }

        let mut x = match (centered, split_rows) {
            (true, true) => (self.w - end_w) / 2.0,
            (true, false) => {
                (self.w + start_w + if start_w > 0.0 { grid_gap } else { 0.0 } - end_w) / 2.0
            }
            _ => self.w - s.side - end_w,
        };
        let y = row_y + (row_h - s.key) / 2.0;
        self.volume(x, y, s.key, out.then_some((before, slider_w)));
        x += volume_w + small_gap;
        for ask in ends {
            let icon = if ask == PageAsk::Pip {
                Icon::Pip
            } else {
                Icon::Ellipsis
            };
            let rect = snap(Rect::new(self.side(x, s.key), y, s.key, s.key));
            let glyph = self.glyph(icon, 20.0);
            let (look, enabled) = self.page_look(ask);
            self.key(
                Ctl::Page(ask),
                rect,
                glyph,
                info.labels.page(ask),
                look,
                enabled,
            );
            x += s.key + small_gap;
        }
        let full = self.i.state.fullscreen;
        let (icon, name) = if full {
            (Icon::Minimize, &info.labels.exit_fullscreen)
        } else {
            (Icon::Maximize, &info.labels.fullscreen)
        };
        let rect = snap(Rect::new(self.side(x, s.key), y, s.key, s.key));
        let glyph = self.glyph(icon, 20.0);
        self.key(Ctl::Fullscreen, rect, glyph, name, Look::Dark, true);
        top
    }

    /// The start of the programme on air in the stream's own time, when the
    /// stream still holds it.
    fn start_in_reach(&self) -> Option<f64> {
        start_in_reach(self.i.info, self.i.state, self.i.now)
    }

    fn volume(&mut self, x: f32, y: f32, key: f32, slider: Option<(f32, f32)>) {
        let r = self.rem;
        let (info, state) = (self.i.info, self.i.state);
        let shown = if state.muted { 0.0 } else { state.volume };
        let level = (shown.clamp(0.0, 100.0) / 100.0) as f32;
        let icon = if level == 0.0 {
            Icon::VolumeX
        } else if level < 0.5 {
            Icon::Volume1
        } else {
            Icon::Volume2
        };
        let (name, look) = if state.muted {
            (&info.labels.unmute, Look::On)
        } else {
            (&info.labels.mute, Look::Dark)
        };
        let rect = snap(Rect::new(self.side(x, key), y, key, key));
        let glyph = self.glyph(icon, 20.0);
        self.key(Ctl::Mute, rect, glyph, name, look, true);
        let Some((before, w)) = slider else {
            return;
        };
        let h = 1.5 * r;
        let sx = x + key + before;
        let slider = Rect::new(self.side(sx, w), y + (key - h) / 2.0, w, h);
        let line_h = (0.3125 * r).round();
        let line = snap(Rect::new(
            slider.x,
            slider.y + (h - line_h) / 2.0,
            w,
            line_h,
        ));
        let rest = white(0.44);
        let parts = match (level, info.rtl) {
            (0.0, _) => vec![(0.0, rest)],
            (1.0, _) => vec![(0.0, WHITE)],
            (l, false) => vec![(0.0, WHITE), (l, rest)],
            (l, true) => vec![(0.0, rest), (1.0 - l, WHITE)],
        };
        self.push(line, Paint::Track { rect: line, parts });
        let over = self.i.touch.volume_held || self.hovered(Ctl::Volume);
        let d = h * THUMB_SHARE;
        let share = if info.rtl { 1.0 - level } else { level };
        let tx = slider.x + d / 2.0 + share * (w - d);
        let d = d * if over { 1.2 } else { 1.0 };
        self.thumb((tx, slider.y + h / 2.0), d, WHITE);
        if over {
            let style = Style {
                tabular: true,
                ..self.small()
            };
            let text = format!("{}%", shown.round());
            let tw = self.m.width(&text, &style).ceil() + 1.25 * r;
            let th = 1.5 * r;
            let rect = Rect::new(slider.x + (w - tw) / 2.0, slider.y - 0.375 * r - th, tw, th);
            self.paper(snap(rect), &text, style);
        }
        // The gaps around it belong to it, so the pointer can cross over.
        let before = before - 1.0;
        let reach = Rect::new(slider.x - before, slider.y, w + before + 0.25 * r, h);
        self.out.hits.push(Hit {
            ctl: Ctl::Volume,
            rect: reach,
            name: info.labels.volume.clone(),
            enabled: true,
        });
        self.out.volume = slider;
    }

    /// Play in the middle, ten seconds around it, the neighbours at the ends.
    fn middle(&mut self, s: &Sizes, x: f32, y: f32, gap: f32, zaps: bool, queue: bool) {
        let (info, state) = (self.i.info, self.i.state);
        let labels = &info.labels;
        let mut x = x;
        let mid = y + s.play / 2.0;
        let round = |x: f32, w: f32, h: f32| snap(Rect::new(x, mid - h / 2.0, w, h));
        let ended = state.ended(info.is_live);
        let steps = if info.is_live {
            state.rewind().is_some()
        } else {
            state.length().is_some() && !ended
        };
        let ahead = steps && (!info.is_live || state.behind_live().is_some());

        let neighbour = |b: &mut Self, x: f32, forward: bool| {
            let (icon, ask, ctl, name) = if forward {
                (
                    Icon::SkipForward,
                    PageAsk::NextItem,
                    Ctl::ChannelDown,
                    &labels.next_channel,
                )
            } else {
                (
                    Icon::SkipBack,
                    PageAsk::PreviousItem,
                    Ctl::ChannelUp,
                    &labels.previous_channel,
                )
            };
            let mut glyph = b.glyph(icon, 20.0);
            glyph.filled = true;
            let rect = round(x, s.key, s.key);
            if zaps {
                b.key(ctl, rect, glyph, name, Look::Dark, true);
            } else {
                let enabled = info.pages.contains(&ask) && !info.disabled.contains(&ask);
                b.key(
                    Ctl::Page(ask),
                    rect,
                    glyph,
                    labels.page(ask),
                    Look::Dark,
                    enabled,
                );
            }
        };
        if zaps || queue {
            neighbour(self, x, false);
            x += s.key + gap;
        }
        self.skip(round(x, s.skip, s.key), false, steps);
        x += s.skip + gap;

        let (icon, size, stroke, name) = if ended {
            (Icon::RotateCcw, 30.0, 2.25, &labels.replay)
        } else if state.paused {
            (Icon::Play, 32.0, 1.5, &labels.play)
        } else {
            (Icon::Pause, 32.0, 1.5, &labels.pause)
        };
        let mut glyph = self.glyph(icon, size);
        glyph.stroke = stroke;
        glyph.filled = !ended;
        self.key(
            Ctl::Play,
            round(x, s.play, s.play),
            glyph,
            name,
            Look::White,
            true,
        );
        x += s.play + gap;

        self.skip(round(x, s.skip, s.key), true, ahead);
        x += s.skip + gap;
        if zaps || queue {
            neighbour(self, x, true);
        }
    }

    fn skip(&mut self, rect: Rect, forward: bool, enabled: bool) {
        let labels = &self.i.info.labels;
        let (ctl, icon, name) = if forward {
            (Ctl::SkipForward, Icon::RotateCw, &labels.skip_forward)
        } else {
            (Ctl::SkipBack, Icon::RotateCcw, &labels.skip_back)
        };
        let mut style = Style {
            tabular: true,
            ..self.style(1.0, 1.5, 600)
        };
        style.track = -0.012 * style.size;
        let glyph = self.glyph(icon, 20.0);
        self.button(Button {
            ctl,
            rect,
            look: Look::Dark,
            icon: Some(glyph),
            text: Some(("10", style)),
            icon_last: forward,
            gap: 0.375 * self.rem,
            left: true,
            right: true,
            name,
            enabled,
        });
    }

    /// The name tag of what the pointer rests on: over it, or under it at the
    /// top of the window.
    fn tip(&mut self) {
        let Some(tip) = self.i.touch.tip else {
            return;
        };
        let Some(hit) = self.out.hits.iter().find(|h| h.ctl == tip) else {
            return;
        };
        let (rect, name) = (hit.rect, hit.name.clone());
        if name.is_empty() {
            return;
        }
        let r = self.rem;
        let style = self.style(0.8125, 1.125, 500);
        let w = self.m.width(&name, &style).ceil() + 1.375 * r;
        let h = 1.75 * r;
        let (gap, margin) = (8.0 * self.i.dpr, 8.0 * self.i.dpr);
        self.in_top = rect.y < self.h / 2.0;
        let y = if self.in_top {
            rect.bottom() + gap
        } else {
            rect.y - gap - h
        };
        let x = (rect.center().0 - w / 2.0)
            .min(self.w - margin - w)
            .max(margin);
        self.paper(snap(Rect::new(x, y, w, h)), &name, style);
        self.in_top = false;
    }
}

/// See [`Builder::start_in_reach`].
pub fn start_in_reach(info: &BarInfo, state: &BarState, now: f64) -> Option<f64> {
    let (start, _) = info.programme.filter(|_| info.is_live)?;
    let (from, to) = state.rewind()?;
    let at = to - (now - start);
    (at >= from).then_some(at)
}

/// A line of text in the middle of a box.
fn line_in(rect: Rect, line: f32) -> Rect {
    Rect::new(rect.x, rect.y + (rect.h - line) / 2.0, rect.w, line)
}

/// On whole pixels, so hairlines and straight edges stay sharp. A half that
/// arithmetic left a hair short still goes up, as on the page.
fn snap(r: Rect) -> Rect {
    let px = |v: f32| (v + 0.02).round();
    let (x, y) = (px(r.x), px(r.y));
    Rect::new(x, y, px(r.right()) - x, px(r.bottom()) - y)
}

/// Dark or white text, whichever reads on `fill`.
fn on_color(fill: Color) -> Color {
    if 0.299 * fill[0] + 0.587 * fill[1] + 0.114 * fill[2] > 0.55 {
        DARK
    } else {
        WHITE
    }
}

#[cfg(test)]
mod tests {
    use super::super::BarLabels;
    use super::*;
    use PageAsk::*;

    /// The widths Chromium gave these words on the page, for a 16 px rem.
    struct Page;

    impl Measure for Page {
        fn width(&self, text: &str, _: &Style) -> f32 {
            match text {
                "Back" => 36.5,
                "Guide" => 40.1,
                "Search" => 49.0,
                "My List" => 50.6,
                "Subtitles" => 63.6,
                "More like this" => 94.0,
                "Channels" => 65.8,
                "Start over" => 70.2,
                "Jump to live" => 81.4,
                "-1:40" => 37.9,
                "1h 28m left" => 79.9,
                "رجوع" => 31.3,
                "الدليل" => 36.3,
                "بحث" => 27.6,
                "قائمتي" => 42.6,
                "الترجمة" => 55.1,
                "المزيد" => 89.8,
                "من البداية" => 59.7,
                _ => 60.0,
            }
        }

        fn balanced(&self, _: &str, _: &Style, max: f32) -> (f32, u32) {
            (max.min(300.0), 1)
        }
    }

    const NOW: f64 = 1_800_000_000.0;

    fn scene(info: &BarInfo, state: &BarState, touch: &Touch, size: (f32, f32)) -> Scene {
        let input = Input {
            info,
            state,
            touch,
            size,
            dpr: 1.0,
            now: NOW,
            clock: &|_| "10:40 AM".into(),
        };
        build(&input, &Page)
    }

    fn film() -> (BarInfo, BarState) {
        let info = BarInfo {
            title: "The Harbour Lights".into(),
            subtitle: Some("2024".into()),
            pages: vec![MyList, Sound, Similar, Guide, Search, Pip, More],
            ..Default::default()
        };
        let state = BarState {
            time: 1454.0,
            duration: Some(6720.0),
            volume: 70.0,
            ..Default::default()
        };
        (info, state)
    }

    fn channel() -> (BarInfo, BarState) {
        let info = BarInfo {
            title: "News Channel One".into(),
            next: Some("No guide information".into()),
            is_live: true,
            pages: vec![Sound, Channels, Guide, Search, Pip, More],
            ..Default::default()
        };
        let state = BarState {
            time: 3500.0,
            seekable: Some((0.0, 3600.0)),
            volume: 70.0,
            ..Default::default()
        };
        (info, state)
    }

    fn check(scene: &Scene, places: &[(Ctl, f32, f32, f32, f32)]) {
        for &(ctl, x, y, w, h) in places {
            let hit = scene.hits.iter().find(|h| h.ctl == ctl);
            let r = hit.unwrap_or_else(|| panic!("{ctl:?} is missing")).rect;
            let near = |a: f32, b: f32| (a - b).abs() <= 1.0;
            assert!(
                near(r.x, x) && near(r.y, y) && near(r.w, w) && near(r.h, h),
                "{ctl:?} is at {r:?}, on the page at {x} {y} {w} {h}"
            );
        }
    }

    // The places below are getBoundingClientRect() of CinemaChrome in Edge.

    #[test]
    fn a_film_lies_where_the_page_has_it() {
        let (info, state) = film();
        let s = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        check(
            &s,
            &[
                (Ctl::Back, 482.0, 14.0, 107.8, 52.0),
                (Ctl::Page(Guide), 604.7, 19.0, 76.1, 42.0),
                (Ctl::Page(Search), 680.9, 19.0, 112.2, 42.0),
                (Ctl::Page(MyList), 808.6, 592.0, 113.8, 44.0),
                (Ctl::Page(Sound), 930.4, 592.0, 126.8, 44.0),
                (Ctl::Page(Similar), 1065.2, 592.0, 157.2, 44.0),
                (Ctl::Seek, 145.6, 654.0, 980.8, 40.0),
                (Ctl::StartOver, 57.6, 718.0, 133.4, 44.0),
                (Ctl::SkipBack, 520.0, 716.0, 76.0, 48.0),
                (Ctl::Play, 608.0, 708.0, 64.0, 64.0),
                (Ctl::SkipForward, 684.0, 716.0, 76.0, 48.0),
                (Ctl::Mute, 874.4, 716.0, 48.0, 48.0),
                (Ctl::Page(Pip), 1058.4, 716.0, 48.0, 48.0),
                (Ctl::Page(More), 1116.4, 716.0, 48.0, 48.0),
                (Ctl::Fullscreen, 1174.4, 716.0, 48.0, 48.0),
            ],
        );
        assert!((s.foot_h - 347.8).abs() <= 1.0, "{}", s.foot_h);
        assert!((s.volume.x - 932.4).abs() <= 1.0, "{:?}", s.volume);
    }

    #[test]
    fn narrow_windows_rearrange_it_as_the_page_does() {
        let (info, state) = film();
        let s = scene(&info, &state, &Touch::default(), (1100.0, 760.0));
        check(
            &s,
            &[
                (Ctl::Play, 473.7, 668.0, 64.0, 64.0),
                (Ctl::StartOver, 49.5, 678.0, 133.4, 44.0),
                (Ctl::Mute, 828.5, 676.0, 48.0, 48.0),
                (Ctl::Page(MyList), 636.7, 552.0, 113.8, 44.0),
            ],
        );
        // The slider comes out with the pointer only.
        assert_eq!(s.volume, Rect::default());
        let touch = Touch {
            hover: Some(Ctl::Mute),
            ..Default::default()
        };
        let out = scene(&info, &state, &touch, (1100.0, 760.0));
        assert!(out.volume.w > 100.0 && out.volume.right() < 886.5);

        let s = scene(&info, &state, &Touch::default(), (900.0, 760.0));
        check(
            &s,
            &[
                (Ctl::Page(MyList), 40.5, 488.0, 113.8, 44.0),
                (Ctl::Seek, 128.5, 550.0, 635.0, 40.0),
                (Ctl::Play, 418.0, 604.0, 64.0, 64.0),
                (Ctl::StartOver, 40.5, 686.0, 133.4, 44.0),
                (Ctl::Mute, 637.5, 684.0, 48.0, 48.0),
                (Ctl::Fullscreen, 811.5, 684.0, 48.0, 48.0),
            ],
        );
        assert!((s.foot_h - 460.6).abs() <= 1.0, "{}", s.foot_h);

        // The smallest window, on a channel behind live.
        let (info, state) = channel();
        let s = scene(&info, &state, &Touch::default(), (800.0, 600.0));
        check(
            &s,
            &[
                (Ctl::Page(Sound), 36.0, 328.0, 126.8, 44.0),
                (Ctl::Seek, 124.0, 390.0, 356.8, 40.0),
                (Ctl::GoLive, 638.6, 392.0, 125.4, 36.0),
                (Ctl::Play, 368.0, 444.0, 64.0, 64.0),
                (Ctl::Fullscreen, 716.0, 524.0, 48.0, 48.0),
            ],
        );
    }

    #[test]
    fn right_to_left_mirrors_all_but_the_timeline_and_the_transport() {
        let (mut info, state) = film();
        info.rtl = true;
        info.labels = BarLabels {
            back: "رجوع".into(),
            start_over: "من البداية".into(),
            pages: [
                (Guide, "الدليل"),
                (Search, "بحث"),
                (MyList, "قائمتي"),
                (Captions, "الترجمة"),
                (Similar, "المزيد"),
            ]
            .map(|(ask, text)| (ask, text.to_string()))
            .to_vec(),
            ..Default::default()
        };
        let s = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        check(
            &s,
            &[
                (Ctl::Back, 680.2, 14.0, 102.6, 52.0),
                (Ctl::Page(Search), 502.1, 19.0, 90.8, 42.0),
                (Ctl::Page(MyList), 344.9, 592.0, 105.8, 44.0),
                (Ctl::StartOver, 1099.5, 718.0, 122.9, 44.0),
                (Ctl::SkipBack, 520.0, 716.0, 76.0, 48.0),
                (Ctl::SkipForward, 684.0, 716.0, 76.0, 48.0),
                (Ctl::Mute, 357.6, 716.0, 48.0, 48.0),
                (Ctl::Fullscreen, 57.6, 716.0, 48.0, 48.0),
            ],
        );
        assert!((s.volume.x - 243.6).abs() <= 1.0, "{:?}", s.volume);
        assert_eq!(s.seek.unwrap().line.x.round(), 146.0);
    }

    #[test]
    fn every_control_stays_in_the_window_at_every_size() {
        let (mut info, state) = channel();
        info.can_zap = true;
        info.channel = Some("One".into());
        info.pages = vec![
            Favorite,
            Record,
            Captions,
            Sound,
            Next,
            Channels,
            Guide,
            Search,
            Pip,
            More,
            LastChannel,
            StartOver,
        ];
        let pages = info.pages.clone();
        for ui_scale in [0.85, 1.0, 1.25, 1.5] {
            for (w, h) in [
                (800.0, 600.0),
                (1024.0, 700.0),
                (1180.0, 640.0),
                (3840.0, 2160.0),
            ] {
                info.ui_scale = ui_scale;
                let s = scene(&info, &state, &Touch::default(), (w, h));
                let foot = h - s.foot_h;
                for ask in &pages {
                    let there = s.hits.iter().any(|hit| hit.ctl == Ctl::Page(*ask));
                    assert!(there, "{w}x{h} at {ui_scale}: no {ask:?}");
                }
                for hit in &s.hits {
                    let r = hit.rect;
                    let strip = r.bottom() <= s.top_h || r.y >= foot;
                    let inside = r.x >= 0.0 && r.right() <= w && r.y >= 0.0 && r.bottom() <= h;
                    assert!(inside && strip, "{w}x{h} at {ui_scale}: {hit:?}");
                }
                for (i, a) in s.hits.iter().enumerate() {
                    for b in &s.hits[i + 1..] {
                        let clear = !a.rect.intersects(&b.rect);
                        assert!(clear, "{w}x{h} at {ui_scale}: {a:?} on {b:?}");
                    }
                }
            }
        }
    }

    #[test]
    fn a_report_that_changes_nothing_on_screen_gives_an_equal_scene() {
        let (info, mut state) = film();
        let before = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        state.time += 0.02;
        let after = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        assert!(before.top == after.top);
        let differ = before.foot.iter().filter(|n| !after.foot.contains(n));
        // The line and its thumb move by a hundredth of a pixel at most.
        assert!(differ.count() <= 3);
    }

    #[test]
    fn the_live_line_is_a_clock_and_seeks_only_what_the_stream_holds() {
        let (mut info, state) = channel();
        info.programme = Some((NOW - 7200.0, NOW + 1800.0));
        let s = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        let axis = s.seek.unwrap();
        assert_eq!((axis.min, axis.max), (NOW - 7200.0, NOW + 1800.0));
        assert_eq!((axis.from, axis.to), (NOW - 3600.0, NOW));
        assert_eq!(axis.value, NOW - 100.0);
        // Before what is held and after now there is nothing to go to.
        assert_eq!(axis.target(axis.line.x), NOW - 3600.0);
        assert_eq!(axis.target(axis.line.right()), NOW);
        // The programme began before the window: only its archive has the start.
        assert!(!s.hits.iter().any(|h| h.ctl == Ctl::StartOver));
        info.programme = Some((NOW - 600.0, NOW + 1800.0));
        assert_eq!(start_in_reach(&info, &state, NOW), Some(3000.0));
    }

    #[test]
    fn at_the_live_edge_there_is_nothing_ahead_and_no_way_back_to_offer() {
        let (info, mut state) = channel();
        state.time = 3595.0;
        let s = scene(&info, &state, &Touch::default(), (1280.0, 800.0));
        assert!(!s.hits.iter().any(|h| h.ctl == Ctl::GoLive));
        let enabled = |ctl| s.hits.iter().find(|h| h.ctl == ctl).unwrap().enabled;
        assert!(enabled(Ctl::SkipBack) && !enabled(Ctl::SkipForward));
    }

    #[test]
    fn the_volume_slider_reaches_both_ends() {
        let slider = Rect::new(100.0, 0.0, 104.0, 24.0);
        assert_eq!(volume_at(slider, 90.0), 0.0);
        assert_eq!(volume_at(slider, 108.0), 0.0);
        assert_eq!(volume_at(slider, 152.0), 50.0);
        assert_eq!(volume_at(slider, 196.0), 100.0);
    }

    #[test]
    fn time_left_reads_as_a_person_says_it() {
        let l = BarLabels::default();
        assert_eq!(left_text(5266.0, &l), "1h 28m left");
        assert_eq!(left_text(7200.0, &l), "2h left");
        assert_eq!(left_text(130.0, &l), "2m left");
        assert_eq!(left_text(42.0, &l), "0:42 left");
    }
}
