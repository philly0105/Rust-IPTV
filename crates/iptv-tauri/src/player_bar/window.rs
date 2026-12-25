//! The two layered popups the bar is drawn in, over the top and the foot of
//! the main window, and everything that moves them: the main window, the
//! mouse, the clock.
//!
//! They are owned by the main window, so Windows keeps them above it, below
//! whatever covers it, and hides them with it; a subclass of the main window
//! tells when it moved. A mouse hook of this one thread tells when the pointer
//! moved over the video, whichever window it is in; there is no polling.
//!
//! One rule holds this together: the state is borrowed while a message is
//! handled, and the caller's `on_action` runs after that, so it may call any
//! function of the module. Messages that arrive while it is borrowed are the
//! windows' own and need nothing from it.

use super::a11y::{self, Names};
use super::draw::{Gfx, Shade, Strip};
use super::scene::{self, Ctl, Input, Node, Rect, Scene, Touch};
use super::{BarAction, BarInfo, BarState, SEEK_STEP};
use std::cell::RefCell;
use std::sync::{Arc, Once};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Foundation::{
    COLORREF, FILETIME, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, SYSTEMTIME, WPARAM,
};
use windows::Win32::Globalization::{GetTimeFormatEx, TIME_NOSECONDS};
use windows::Win32::Graphics::Gdi::{ClientToScreen, AC_SRC_ALPHA, AC_SRC_OVER, BLENDFUNCTION};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::System::Time::{FileTimeToSystemTime, SystemTimeToTzSpecificLocalTime};
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    ReleaseCapture, SetCapture, TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;

const CLASS: PCWSTR = w!("TsrustIptvPlayerBar");

/// How long the pointer rests before the bar goes (`HIDE_AFTER_MS`).
const IDLE_MS: u32 = 2600;
/// `--duration-base`
const FADE: Duration = Duration::from_millis(200);
/// Before a control says its name, as the page's tooltips.
const TIP_MS: u32 = 400;
/// `BAR_READOUT_MS`
const READOUT_MS: u32 = 1800;
/// A page that has not taken over by now is not coming.
const BUSY_MS: u32 = 6000;
/// How long mpv has to report what was asked of it before its word counts.
const SETTLE: Duration = Duration::from_millis(1500);
/// One turn of the buffering dial.
const TURN: Duration = Duration::from_millis(1400);

/// Timers of the foot's window.
const T_IDLE: usize = 1;
const T_FADE: usize = 2;
const T_TIP: usize = 3;
const T_READOUT: usize = 4;
const T_CLOCK: usize = 5;
const T_SPIN: usize = 6;
const T_BUSY: usize = 7;

const SUBCLASS: usize = 0x6261_7231; // "bar1"

/// The main window's client area on the screen, and its scale.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Place {
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    dpi: u32,
}

struct Bar {
    main: HWND,
    top: HWND,
    foot: HWND,
    hook: HHOOK,
    on_action: Arc<dyn Fn(BarAction) + Send + Sync>,
    info: BarInfo,
    state: BarState,
    touch: Touch,
    place: Place,
    /// Only while the bar can be seen.
    gfx: Option<Gfx>,
    scene: Scene,
    names: Names,
    /// Coming or here, as opposed to going or gone.
    up: bool,
    /// It went with the main window, and comes back with it.
    away: bool,
    alpha: u8,
    fade: Option<(Instant, u8)>,
    /// The control the button went down on.
    press: Option<Ctl>,
    pointer: POINT,
    /// Asked of mpv and not reported back yet.
    sought: Option<(f64, Instant)>,
    level: Option<(f64, bool, Instant)>,
    /// The window whose cursor is hidden.
    cursor_off: Option<HWND>,
    since: Instant,
}

thread_local! {
    static BAR: RefCell<Option<Bar>> = const { RefCell::new(None) };
}

/// Runs `f` on the bar, when there is one and nothing else has it.
fn with<T>(f: impl FnOnce(&mut Bar) -> T) -> Option<T> {
    BAR.with(|b| b.try_borrow_mut().ok()?.as_mut().map(f))
}

/// Runs `f`, then tells the caller what the user did, with the bar let go.
fn act(f: impl FnOnce(&mut Bar) -> Vec<BarAction>) {
    if let Some((actions, tell)) = with(|b| (f(b), Arc::clone(&b.on_action))) {
        for action in actions {
            tell(action);
        }
    }
}

// ---- The module's functions ------------------------------------------------

/// Shows the bar over `main_hwnd` and reports what the user does with it on
/// `on_action`, which is called on this thread and may call back in here. A
/// bar that shows already is replaced.
pub fn show(
    main_hwnd: isize,
    info: BarInfo,
    state: BarState,
    on_action: Box<dyn Fn(BarAction) + Send + Sync>,
) -> Result<(), String> {
    hide();
    let main = HWND(main_hwnd as *mut core::ffi::c_void);
    // SAFETY: queries that accept any handle.
    let thread = unsafe { GetWindowThreadProcessId(main, None) };
    if thread == 0 || thread != unsafe { GetCurrentThreadId() } {
        return Err("the player bar needs the main window's own thread".into());
    }
    let failed = |what: &str, e: windows::core::Error| format!("{what}: {e}");
    register_class();
    let gfx = Gfx::new().map_err(|e| failed("Direct2D", e))?;
    let top = create(main).map_err(|e| failed("player bar window", e))?;
    let foot = match create(main) {
        Ok(foot) => foot,
        Err(e) => {
            // SAFETY: made above, on this thread.
            let _ = unsafe { DestroyWindow(top) };
            return Err(failed("player bar window", e));
        }
    };
    // SAFETY: a hook of this thread alone, removed in `hide`.
    let hook = unsafe { SetWindowsHookExW(WH_MOUSE, Some(mouse_hook), None, thread) };
    let hook = match hook {
        Ok(hook) => hook,
        Err(e) => {
            // SAFETY: made above, on this thread.
            unsafe {
                let _ = DestroyWindow(top);
                let _ = DestroyWindow(foot);
            }
            return Err(failed("mouse hook", e));
        }
    };
    let mut pointer = POINT::default();
    // SAFETY: `main` is a live window of this thread; the subclass is removed
    // in `hide` or as the window goes.
    unsafe {
        let _ = GetCursorPos(&mut pointer);
        let _ = SetWindowSubclass(main, Some(main_proc), SUBCLASS, 0);
    }
    let mut bar = Bar {
        main,
        top,
        foot,
        hook,
        on_action: Arc::from(on_action),
        info,
        state,
        touch: Touch::default(),
        place: place(main).unwrap_or(Place {
            x: 0,
            y: 0,
            w: 1,
            h: 1,
            dpi: 96,
        }),
        gfx: Some(gfx),
        scene: Scene::default(),
        names: Names::default(),
        up: false,
        away: false,
        alpha: 0,
        fade: None,
        press: None,
        pointer,
        sought: None,
        level: None,
        cursor_off: None,
        since: Instant::now(),
    };
    bar.poke();
    BAR.with(|b| *b.borrow_mut() = Some(bar));
    Ok(())
}

/// mpv's latest report. Paints only what changed on the screen, and nothing
/// while the bar is out of sight.
pub fn update(state: BarState) {
    with(|b| b.update(state));
}

/// What plays changed (a zap, the next programme), or the labels did.
pub fn set_info(info: BarInfo) {
    with(|b| {
        b.info = info;
        b.sought = None;
        b.touch.scrub = None;
        b.touch.busy = None;
        b.refresh();
    });
}

/// The user did something: the bar shows, and stays its time again.
pub fn poke() {
    with(Bar::poke);
}

/// Takes the bar away and frees everything it held.
pub fn hide() {
    let bar = BAR.with(|b| b.try_borrow_mut().ok().and_then(|mut b| b.take()));
    if let Some(mut bar) = bar {
        bar.cursor(true);
        // SAFETY: all made by `show` on this thread; windows that went with
        // the main window only report an error.
        unsafe {
            let _ = RemoveWindowSubclass(bar.main, Some(main_proc), SUBCLASS);
            let _ = UnhookWindowsHookEx(bar.hook);
            let _ = DestroyWindow(bar.top);
            let _ = DestroyWindow(bar.foot);
        }
    }
}

/// Between [`show`] and [`hide`], whether or not the bar has faded out.
pub fn is_shown() -> bool {
    BAR.with(|b| b.try_borrow().map_or(true, |b| b.is_some()))
}

/// What the keys decide by.
pub(super) fn snapshot() -> Option<(BarInfo, BarState)> {
    with(|b| (b.info.clone(), b.state.clone()))
}

/// A key asked for this level: the next step starts from it.
pub(super) fn expect_volume(volume: f64) {
    with(|b| {
        b.set_level(volume, b.state.muted && volume == 0.0);
        b.say_level();
        b.poke();
    });
}

// ---- What happens ----------------------------------------------------------

impl Bar {
    fn update(&mut self, mut state: BarState) {
        // Until mpv has caught up, the bar shows what it was asked for.
        if let Some((time, at)) = self.sought {
            if (state.time - time).abs() < 3.0 || at.elapsed() > SETTLE {
                self.sought = None;
            } else {
                state.time = time;
            }
        }
        if let Some((volume, muted, at)) = self.level {
            let there = (state.volume - volume).abs() < 1.0 && state.muted == muted;
            if there || at.elapsed() > SETTLE {
                self.level = None;
            } else {
                (state.volume, state.muted) = (volume, muted);
            }
        }
        let louder = (state.volume - self.state.volume).abs() >= 1.0;
        let said = louder || state.muted != self.state.muted;
        let holds = |s: &BarState| s.paused || s.buffering;
        let (held, hold) = (holds(&self.state), holds(&state));
        self.state = state;
        if said {
            self.say_level();
        }
        if said || hold != held {
            // Also when it ends: the bar then stays its time once more.
            self.poke();
        } else {
            self.refresh();
        }
    }

    fn set_level(&mut self, volume: f64, muted: bool) {
        (self.state.volume, self.state.muted) = (volume, muted);
        self.level = Some((volume, muted, Instant::now()));
    }

    /// The level at the top of the window for a moment.
    fn say_level(&mut self) {
        let labels = &self.info.labels;
        self.touch.readout = Some(if self.state.muted {
            labels.muted.clone()
        } else {
            let percent = self.state.volume.round().to_string();
            labels.volume_percent.replace("{percent}", &percent)
        });
        self.timer(T_READOUT, READOUT_MS);
    }

    /// The bar stays up for something other than the time since the last move.
    fn holds(&self) -> bool {
        self.state.paused
            || self.state.buffering
            || self.press.is_some()
            || self.touch.hover.is_some()
            || self.touch.busy.is_some()
    }

    fn poke(&mut self) {
        self.timer(T_IDLE, IDLE_MS);
        if self.up {
            self.refresh();
            return;
        }
        // Minimized or in the tray, its popups would stand on the desktop
        // alone. `follow` brings up a bar that is due when it comes back.
        let Some(place) = place(self.main) else {
            return;
        };
        self.place = place;
        self.cursor(true);
        self.up = true;
        self.away = false;
        if self.gfx.is_none() {
            match Gfx::new() {
                Ok(gfx) => self.gfx = Some(gfx),
                Err(err) => {
                    tracing::warn!(%err, "player bar: Direct2D");
                    self.up = false;
                    return;
                }
            }
        }
        self.paint(true);
        // SAFETY: shows this thread's own windows without activating them.
        unsafe {
            let _ = ShowWindow(self.top, SW_SHOWNOACTIVATE);
            let _ = ShowWindow(self.foot, SW_SHOWNOACTIVATE);
        }
        self.begin_fade();
    }

    /// Starts to go, unless something holds the bar.
    fn rest(&mut self) {
        if self.up && !self.holds() {
            self.up = false;
            self.touch.tip = None;
            self.begin_fade();
        }
    }

    fn begin_fade(&mut self) {
        self.fade = Some((Instant::now(), self.alpha));
        if motion() {
            self.timer(T_FADE, USER_TIMER_MINIMUM);
        }
        self.step_fade();
    }

    fn step_fade(&mut self) {
        let Some((start, from)) = self.fade else {
            return;
        };
        let to = if self.up { 255.0 } else { 0.0 };
        let t = if motion() {
            (start.elapsed().as_secs_f32() / FADE.as_secs_f32()).min(1.0)
        } else {
            1.0
        };
        let eased = 1.0 - (1.0 - t) * (1.0 - t);
        self.alpha = (f32::from(from) + (to - f32::from(from)) * eased).round() as u8;
        for hwnd in [self.top, self.foot] {
            let blend = BLENDFUNCTION {
                BlendOp: AC_SRC_OVER as u8,
                BlendFlags: 0,
                SourceConstantAlpha: self.alpha,
                AlphaFormat: AC_SRC_ALPHA as u8,
            };
            let blend = Some(&raw const blend);
            // SAFETY: changes only the opacity; `blend` outlives the call.
            let _ = unsafe {
                UpdateLayeredWindow(
                    hwnd,
                    None,
                    None,
                    None,
                    None,
                    None,
                    COLORREF(0),
                    blend,
                    ULW_ALPHA,
                )
            };
        }
        if t >= 1.0 {
            self.fade = None;
            self.stop(T_FADE);
            if !self.up {
                self.gone();
            }
        }
    }

    /// Out of sight: nothing is kept that showing it again can make anew.
    fn gone(&mut self) {
        // SAFETY: hides this thread's own windows.
        unsafe {
            let _ = ShowWindow(self.top, SW_HIDE);
            let _ = ShowWindow(self.foot, SW_HIDE);
        }
        for timer in [T_TIP, T_CLOCK, T_SPIN] {
            self.stop(timer);
        }
        self.touch.hover = None;
        self.scene = Scene::default();
        self.gfx = None;
        self.cursor(false);
    }

    /// The main window moved, changed its size or its screen.
    fn follow(&mut self) {
        let Some(place) = place(self.main) else {
            // Windows takes popups along when their owner is minimized, but
            // not when it is hidden (the tray).
            if self.gfx.is_some() {
                self.away = true;
                self.up = false;
                self.alpha = 0;
                self.fade = None;
                self.stop(T_FADE);
                self.gone();
            }
            return;
        };
        if !self.up && (self.away || self.holds()) {
            self.poke();
            return;
        }
        if place == self.place {
            return;
        }
        let old = std::mem::replace(&mut self.place, place);
        if self.gfx.is_none() {
            return;
        }
        if (old.w, old.h, old.dpi) != (place.w, place.h, place.dpi) {
            self.paint(true);
            return;
        }
        let flags = SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE;
        for (hwnd, y) in [
            (self.top, 0),
            (self.foot, place.h - self.scene.foot_h as i32),
        ] {
            // SAFETY: moves this thread's own windows.
            let _ = unsafe { SetWindowPos(hwnd, None, place.x, place.y + y, 0, 0, flags) };
        }
    }

    // ---- Painting ----------------------------------------------------------

    fn refresh(&mut self) {
        if self.gfx.is_some() {
            self.paint(false);
        }
    }

    fn paint(&mut self, all: bool) {
        let Some(gfx) = self.gfx.as_mut() else {
            return;
        };
        let p = self.place;
        self.touch.spin = if self.state.buffering {
            self.since.elapsed().as_secs_f32() / TURN.as_secs_f32() % 1.0
        } else {
            0.0
        };
        let locale = HSTRING::from(&self.info.locale);
        let scene = scene::build(
            &Input {
                info: &self.info,
                state: &self.state,
                touch: &self.touch,
                size: (p.w as f32, p.h as f32),
                dpr: p.dpi as f32 / 96.0,
                now: unix_now(),
                clock: &|at| clock(at, &locale),
            },
            gfx,
        );
        let old = std::mem::take(&mut self.scene);
        let foot_y = p.h as f32 - scene.foot_h;
        for (hwnd, y, h, was, nodes, before) in [
            (self.top, 0.0, scene.top_h, old.top_h, &scene.top, &old.top),
            (
                self.foot,
                foot_y,
                scene.foot_h,
                old.foot_h,
                &scene.foot,
                &old.foot,
            ),
        ] {
            let dirty = if all || h != was {
                None
            } else {
                match changed(before, nodes) {
                    Some(dirty) => Some(dirty),
                    None => continue,
                }
            };
            let shade: Shade = if y == 0.0 {
                vec![(0.0, 0.62), (h, 0.0)]
            } else {
                let fade = scene.fade;
                let mid = (h * 0.55).max(fade);
                vec![
                    (0.0, 0.0),
                    (fade * 0.48, 0.26),
                    (fade, 0.68),
                    (mid, 0.9),
                    (h, 0.96),
                ]
            };
            let strip = Strip {
                hwnd,
                at: POINT {
                    x: p.x,
                    y: p.y + y as i32,
                },
                size: SIZE {
                    cx: p.w,
                    cy: h as i32,
                },
                origin_y: y,
                shade,
                nodes,
                dirty,
                alpha: self.alpha,
            };
            if let Err(err) = gfx.paint(&strip) {
                tracing::warn!(%err, "player bar: painting failed");
            }
        }
        let level = if self.state.muted {
            0.0
        } else {
            self.state.volume
        };
        let strips = [(self.top, 0.0), (self.foot, foot_y)];
        self.names.sync(&scene, level, strips);
        self.scene = scene;
        // The clock runs on by itself on live TV; a title's time is mpv's.
        self.run(T_CLOCK, self.info.is_live, 1000);
        self.run(T_SPIN, self.state.buffering, 100);
    }

    // ---- The pointer -------------------------------------------------------

    /// In the scene's coordinates.
    fn local(&self, p: POINT) -> (f32, f32) {
        ((p.x - self.place.x) as f32, (p.y - self.place.y) as f32)
    }

    fn hit(&self, p: POINT) -> Option<Ctl> {
        let (x, y) = self.local(p);
        self.up.then(|| self.scene.hit(x, y).map(|h| h.ctl))?
    }

    /// The pointer moved to `p` (screen) over one of our windows.
    fn moved(&mut self, p: POINT) -> Vec<BarAction> {
        // Windows also sends moves when only what is under the pointer changed.
        if p == self.pointer {
            return Vec::new();
        }
        self.pointer = p;
        let (x, _) = self.local(p);
        let hover = self.press.or_else(|| self.hit(p));
        if hover != self.touch.hover {
            self.hover(hover);
        }
        self.touch.x = x;
        let mut actions = Vec::new();
        match (self.press, &self.scene.seek) {
            (Some(Ctl::Seek), Some(axis)) => self.touch.scrub = Some(axis.target(x)),
            (Some(Ctl::Volume), _) => actions.extend(self.slide(x)),
            _ => {}
        }
        self.poke();
        actions
    }

    fn hover(&mut self, ctl: Option<Ctl>) {
        self.touch.hover = ctl;
        self.touch.tip = None;
        let named = ctl.filter(|c| !matches!(c, Ctl::Seek | Ctl::Volume));
        self.run(T_TIP, named.is_some(), TIP_MS);
        if ctl.is_some() {
            for hwnd in [self.top, self.foot] {
                let mut track = TRACKMOUSEEVENT {
                    cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                    dwFlags: TME_LEAVE,
                    hwndTrack: hwnd,
                    dwHoverTime: 0,
                };
                // SAFETY: `track` outlives the call.
                let _ = unsafe { TrackMouseEvent(&mut track) };
            }
        }
    }

    /// The volume to the pointer's place on the slider.
    fn slide(&mut self, x: f32) -> Option<BarAction> {
        let mut level = scene::volume_at(self.scene.volume, x);
        if self.info.rtl {
            level = 100.0 - level;
        }
        if level == self.state.volume && !self.state.muted {
            return None;
        }
        self.set_level(level, self.state.muted && level == 0.0);
        Some(BarAction::SetVolume(level))
    }

    fn down(&mut self, p: POINT) -> Vec<BarAction> {
        let Some(ctl) = self.hit(p) else {
            return Vec::new();
        };
        let (x, _) = self.local(p);
        self.press = Some(ctl);
        self.touch.hover = Some(ctl);
        self.touch.x = x;
        self.touch.tip = None;
        self.stop(T_TIP);
        let mut actions = Vec::new();
        match (ctl, &self.scene.seek) {
            (Ctl::Seek, Some(axis)) => self.touch.scrub = Some(axis.target(x)),
            (Ctl::Volume, _) => {
                self.touch.volume_held = true;
                actions.extend(self.slide(x));
            }
            _ => {}
        }
        self.poke();
        actions
    }

    fn up(&mut self, p: POINT) -> Vec<BarAction> {
        let pressed = self.press.take();
        self.touch.volume_held = false;
        let scrub = self.touch.scrub.take();
        let over = self.hit(p);
        let actions = match (pressed, scrub) {
            (Some(Ctl::Seek), Some(to)) => self.seek_to(to),
            (Some(ctl), _) if over == pressed => self.click(ctl),
            _ => Vec::new(),
        };
        if over != self.touch.hover {
            self.hover(over);
        }
        self.poke();
        actions
    }

    /// The press ended without a release (another window took the mouse).
    fn let_go(&mut self) {
        if self.press.take().is_some() {
            self.touch.volume_held = false;
            self.touch.scrub = None;
            self.touch.hover = None;
            self.poke();
        }
    }

    /// `to` is on the seek bar's axis: the clock, on live TV.
    fn seek_to(&mut self, to: f64) -> Vec<BarAction> {
        let time = match self.state.rewind() {
            Some((_, end)) if self.info.is_live => end - (unix_now() - to).max(0.0),
            _ => to,
        };
        self.seek(time)
    }

    fn seek(&mut self, time: f64) -> Vec<BarAction> {
        self.state.time = time;
        self.sought = Some((time, Instant::now()));
        vec![BarAction::SeekTo(time)]
    }

    fn click(&mut self, ctl: Ctl) -> Vec<BarAction> {
        use BarAction::*;
        let ended = self.state.ended(self.info.is_live);
        let action = match ctl {
            Ctl::Back => Back,
            Ctl::ChannelUp => ChannelUp,
            Ctl::ChannelDown => ChannelDown,
            Ctl::SkipBack => SeekBy(-SEEK_STEP),
            Ctl::SkipForward => SeekBy(SEEK_STEP),
            Ctl::Fullscreen => ToggleFullscreen,
            Ctl::GoLive => GoLive,
            Ctl::Mute => {
                self.set_level(self.state.volume, !self.state.muted);
                ToggleMute
            }
            Ctl::Play if !ended => TogglePause,
            // From the start, and playing.
            Ctl::Play | Ctl::StartOver => {
                let start = scene::start_in_reach(&self.info, &self.state, unix_now());
                let mut actions = self.seek(start.unwrap_or(0.0));
                if self.state.paused {
                    actions.push(TogglePause);
                }
                return actions;
            }
            Ctl::Page(ask) => {
                self.touch.busy = Some(ask);
                self.timer(T_BUSY, BUSY_MS);
                Page(ask)
            }
            Ctl::Seek | Ctl::Volume => return Vec::new(),
        };
        vec![action]
    }

    /// Hides the cursor over the video, or brings it back.
    fn cursor(&mut self, on: bool) {
        // SAFETY: cursor calls and a subclass on a window of this thread.
        unsafe {
            if on {
                if let Some(hwnd) = self.cursor_off.take() {
                    let _ = RemoveWindowSubclass(hwnd, Some(cursor_proc), SUBCLASS);
                    if let Ok(arrow) = LoadCursorW(None, IDC_ARROW) {
                        SetCursor(Some(arrow));
                    }
                }
                return;
            }
            let mut p = POINT::default();
            if GetCursorPos(&mut p).is_err() {
                return;
            }
            let (x, y) = (p.x - self.place.x, p.y - self.place.y);
            let inside = x >= 0 && y >= 0 && x < self.place.w && y < self.place.h;
            let hwnd = WindowFromPoint(p);
            let ours = GetWindowThreadProcessId(hwnd, None) == GetCurrentThreadId()
                && GetAncestor(hwnd, GA_ROOT) == self.main;
            if inside && ours && SetWindowSubclass(hwnd, Some(cursor_proc), SUBCLASS, 0).as_bool() {
                self.cursor_off = Some(hwnd);
                SetCursor(None);
            }
        }
    }

    // ---- Timers ------------------------------------------------------------

    fn timer(&self, id: usize, ms: u32) {
        // SAFETY: a timer of this thread's own window.
        unsafe { SetTimer(Some(self.foot), id, ms, None) };
    }

    fn stop(&self, id: usize) {
        // SAFETY: as above; one that does not run is no error.
        let _ = unsafe { KillTimer(Some(self.foot), id) };
    }

    fn run(&self, id: usize, on: bool, ms: u32) {
        if on {
            self.timer(id, ms);
        } else {
            self.stop(id);
        }
    }

    fn tick(&mut self, id: usize) {
        match id {
            T_FADE => return self.step_fade(),
            // These run on until they are stopped.
            T_CLOCK | T_SPIN => {}
            _ => self.stop(id),
        }
        match id {
            T_IDLE => return self.rest(),
            T_TIP => self.touch.tip = self.touch.hover,
            T_READOUT => self.touch.readout = None,
            T_BUSY => {
                self.touch.busy = None;
                self.timer(T_IDLE, IDLE_MS);
            }
            _ => {}
        }
        self.refresh();
    }
}

/// Where two lists of shapes differ.
fn changed(before: &[Node], after: &[Node]) -> Option<Rect> {
    let only = |a: &[Node], b: &[Node]| {
        a.iter()
            .filter(|n| !b.contains(n))
            .map(|n| n.bounds)
            .reduce(|a, b| a.union(&b))
    };
    match (only(before, after), only(after, before)) {
        (Some(a), Some(b)) => Some(a.union(&b)),
        (a, b) => a.or(b),
    }
}

// ---- Windows ---------------------------------------------------------------

fn register_class() {
    static ONCE: Once = Once::new();
    ONCE.call_once(|| {
        // SAFETY: a plain class with static strings.
        unsafe {
            let instance: HINSTANCE = GetModuleHandleW(None).map(Into::into).unwrap_or_default();
            let class = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(strip_proc),
                hInstance: instance,
                lpszClassName: CLASS,
                ..Default::default()
            };
            // A failure shows as the window that cannot be made.
            RegisterClassExW(&class);
        }
    });
}

fn create(main: HWND) -> windows::core::Result<HWND> {
    // SAFETY: a popup owned by a window of this thread.
    unsafe {
        let instance: HINSTANCE = GetModuleHandleW(None)?.into();
        CreateWindowExW(
            WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW,
            CLASS,
            w!("Player controls"),
            WS_POPUP,
            0,
            0,
            1,
            1,
            Some(main),
            None,
            Some(instance),
            None,
        )
    }
}

/// `None` while the main window is out of sight or has no size.
fn place(main: HWND) -> Option<Place> {
    let mut r = RECT::default();
    let mut at = POINT::default();
    // SAFETY: queries on a live window; the pointers outlive the calls.
    unsafe {
        let seen = IsWindowVisible(main).as_bool() && !IsIconic(main).as_bool();
        if !seen || GetClientRect(main, &mut r).is_err() {
            return None;
        }
        if !ClientToScreen(main, &mut at).as_bool() || r.right <= 0 || r.bottom <= 0 {
            return None;
        }
        Some(Place {
            x: at.x,
            y: at.y,
            w: r.right,
            h: r.bottom,
            dpi: dpi(main),
        })
    }
}

fn dpi(main: HWND) -> u32 {
    // For looking at a scale the screens here do not have.
    #[cfg(debug_assertions)]
    if let Some(dpi) = std::env::var("TSRUST_BAR_DPI")
        .ok()
        .and_then(|v| v.parse().ok())
    {
        return dpi;
    }
    // SAFETY: a query on a live window.
    match unsafe { GetDpiForWindow(main) } {
        0 => 96,
        dpi => dpi,
    }
}

/// Windows' "Animation effects" setting.
fn motion() -> bool {
    let mut on = windows::core::BOOL(1);
    // SAFETY: `on` outlives the call.
    let _ = unsafe {
        SystemParametersInfoW(
            SPI_GETCLIENTAREAANIMATION,
            0,
            Some((&raw mut on).cast()),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
    };
    on.as_bool()
}

fn unix_now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0.0, |d| d.as_secs_f64())
}

/// [`clock`] for text made outside the bar.
pub fn clock_text(unix: f64, locale: &str) -> String {
    clock(unix, &HSTRING::from(locale))
}

/// Clock time in the app's language: "8:30 PM", "20:30".
fn clock(unix: f64, locale: &HSTRING) -> String {
    const TO_1601: f64 = 11_644_473_600.0;
    let ticks = ((unix + TO_1601) * 1e7).max(0.0) as u64;
    let file = FILETIME {
        dwLowDateTime: ticks as u32,
        dwHighDateTime: (ticks >> 32) as u32,
    };
    let (mut utc, mut local) = (SYSTEMTIME::default(), SYSTEMTIME::default());
    let mut text = [0u16; 40];
    // SAFETY: conversions between structures that outlive the calls.
    let n = unsafe {
        if FileTimeToSystemTime(&file, &mut utc).is_err()
            || SystemTimeToTzSpecificLocalTime(None, &utc, &mut local).is_err()
        {
            return String::new();
        }
        let local = Some(&raw const local);
        let none = PCWSTR::null();
        match GetTimeFormatEx(locale, TIME_NOSECONDS, local, none, Some(&mut text)) {
            // Not a language Windows knows: the user's own.
            0 => GetTimeFormatEx(none, TIME_NOSECONDS, local, none, Some(&mut text)),
            n => n,
        }
    };
    String::from_utf16_lossy(&text[..(n.max(1) - 1) as usize])
}

/// Signed screen coordinates from a mouse message's `lparam`.
fn point(lparam: LPARAM) -> POINT {
    POINT {
        x: i32::from(lparam.0 as u16 as i16),
        y: i32::from((lparam.0 >> 16) as u16 as i16),
    }
}

unsafe extern "system" fn strip_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let on_screen = || {
        let mut p = point(lparam);
        // SAFETY: a conversion for a window of this thread.
        let _ = unsafe { ClientToScreen(hwnd, &mut p) };
        p
    };
    match msg {
        // Only the controls are here for the mouse; the shade lets it through
        // to the video, which is the main window's and so of this thread.
        WM_NCHITTEST => {
            let over = with(|b| b.hit(point(lparam))).flatten().is_some();
            let code = if over {
                HTCLIENT as isize
            } else {
                HTTRANSPARENT as isize
            };
            return LRESULT(code);
        }
        WM_MOUSEACTIVATE => return LRESULT(MA_NOACTIVATE as isize),
        WM_SETCURSOR => {
            // SAFETY: a system cursor.
            unsafe {
                if let Ok(hand) = LoadCursorW(None, IDC_HAND) {
                    SetCursor(Some(hand));
                }
            }
            return LRESULT(1);
        }
        WM_LBUTTONDOWN => {
            let main = with(|b| b.main);
            // SAFETY: capture of our own window; the main window comes up as
            // it would under a click on itself.
            unsafe {
                SetCapture(hwnd);
                if let Some(main) = main.filter(|m| *m != GetForegroundWindow()) {
                    let _ = SetForegroundWindow(main);
                }
            }
            let p = on_screen();
            act(|b| b.down(p));
            return LRESULT(0);
        }
        WM_LBUTTONUP => {
            let p = on_screen();
            let mut actions = Vec::new();
            let tell = with(|b| {
                actions = b.up(p);
                Arc::clone(&b.on_action)
            });
            // After the press is over, which it would otherwise call off.
            // SAFETY: gives back our own capture.
            let _ = unsafe { ReleaseCapture() };
            if let Some(tell) = tell {
                actions.into_iter().for_each(|a| tell(a));
            }
            return LRESULT(0);
        }
        WM_CAPTURECHANGED => {
            with(Bar::let_go);
        }
        WM_MOUSELEAVE => {
            with(|b| {
                let mut p = POINT::default();
                // SAFETY: `p` outlives the call.
                let _ = unsafe { GetCursorPos(&mut p) };
                if b.press.is_none() && b.touch.hover.is_some() && b.hit(p).is_none() {
                    b.hover(None);
                    b.poke();
                }
            });
        }
        WM_TIMER => {
            with(|b| b.tick(wparam.0));
            return LRESULT(0);
        }
        a11y::PRESSED => {
            let child = HWND(lparam.0 as *mut core::ffi::c_void);
            act(|b| {
                let ctl = b.names.ctl(child);
                let actions = ctl.map(|c| b.click(c)).unwrap_or_default();
                b.poke();
                actions
            });
            return LRESULT(0);
        }
        // A slider moved from outside.
        WM_HSCROLL => {
            let child = HWND(lparam.0 as *mut core::ffi::c_void);
            act(|b| {
                let value = f64::from(a11y::slider_value(child));
                let actions = match (b.names.ctl(child), &b.scene.seek) {
                    (Some(Ctl::Seek), Some(axis)) => {
                        let to = (axis.min + value).max(axis.from).min(axis.to);
                        b.seek_to(to)
                    }
                    (Some(Ctl::Volume), _) => {
                        b.set_level(value, b.state.muted && value == 0.0);
                        vec![BarAction::SetVolume(value)]
                    }
                    _ => Vec::new(),
                };
                b.poke();
                actions
            });
            return LRESULT(0);
        }
        _ => {}
    }
    // SAFETY: the unmodified message to the default procedure.
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

/// Every mouse message of this thread, before its window gets it.
unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && matches!(wparam.0 as u32, WM_MOUSEMOVE | WM_NCMOUSEMOVE) {
        // SAFETY: for these messages `lparam` points at this structure.
        let (p, hwnd) = unsafe {
            let info = &*(lparam.0 as *const MOUSEHOOKSTRUCT);
            (info.pt, info.hwnd)
        };
        act(|b| {
            // SAFETY: a query that accepts any handle.
            let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
            if [b.main, b.top, b.foot].contains(&root) {
                b.moved(p)
            } else {
                Vec::new()
            }
        });
    }
    // SAFETY: passes the message on.
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

unsafe extern "system" fn main_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // SAFETY: the unmodified message to the window's own procedure.
    let result = unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) };
    match msg {
        WM_WINDOWPOSCHANGED | WM_DPICHANGED | WM_SHOWWINDOW => {
            with(Bar::follow);
        }
        WM_NCDESTROY => hide(),
        _ => {}
    }
    result
}

/// On the window under a resting pointer: it shows none.
unsafe extern "system" fn cursor_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // SAFETY: cursor and subclass calls on a window of this thread.
    unsafe {
        match msg {
            WM_SETCURSOR if (lparam.0 & 0xffff) as u32 == HTCLIENT => {
                SetCursor(None);
                return LRESULT(1);
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(cursor_proc), SUBCLASS);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}
