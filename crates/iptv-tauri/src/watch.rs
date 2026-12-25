//! Stands in for the page while embedded mpv plays without one.
//!
//! The page hands a playing item over and closes (`page_sleep`,
//! src/features/player/handover.ts); mpv and its window stay. This keeps the
//! video over the whole window under the native controls (`player_bar`), saves
//! the position and the watch time as the page did, and opens the page again
//! when the user asks for something only the page does, when playback fails or
//! stops, and at `wakeAt`, shortly before a film ends. The new page takes the
//! running mpv over (`player.adopt`) and does what was asked (`player.ask`).
#![cfg(windows)]

use iptv_core::model::{ItemRef, MpvState, MpvTrackType, PlayerSource};
use iptv_core::player::{embedded, Bounds};
use iptv_core::rpc::RpcRouter;
use iptv_core::{AppState, CoreResult};
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, SetFocus, VK_CONTROL, VK_MENU, VK_SHIFT,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, GetForegroundWindow, GetWindow, KillTimer, PostMessageW, SetTimer, SetWindowPos,
    GW_HWNDPREV, HWND_TOP, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, WM_APP, WM_CREATE, WM_KEYDOWN,
    WM_NCDESTROY, WM_PARENTNOTIFY, WM_SYSKEYDOWN, WM_TIMER,
};

use crate::pip_state::MAIN_WINDOW;
use crate::player_bar::{self, BarAction, BarState, KeyResult, PageAsk};
use crate::watch_bar::{page_ask, page_key, Bar};
use crate::watch_zap::{self, Step};

const TICK: Duration = Duration::from_secs(1);
/// Seconds of playback between two saves of the position, as in the page.
const SAVE_EVERY: u32 = 5;
/// Seconds watched between two entries in the watch log.
const LOG_EVERY: u32 = 60;
/// A channel that takes longer to open gets the page, which says so and offers
/// another copy (`SLOW_START_MS` in reconnect.ts).
const SLOW_START: Duration = Duration::from_secs(4);
/// Seconds a playing video may stand still before the page looks after it
/// (its stall detection, features/player/reconnect.ts, needs a few more).
const STALLED: u32 = 6;
/// How long the native controls wait for the page's own before they go.
const BAR_LINGER: Duration = Duration::from_secs(4);
/// Volume change per wheel notch, in percent, as over the page's player.
const WHEEL_STEP: f64 = 5.0;
const SUBCLASS_ID: usize = 0x7773;

/// What the page left: see `Handover` in handover.ts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Play {
    /// Fullscreen, or over the whole window.
    filled: bool,
    #[serde(default)]
    window_filled: bool,
    #[serde(default)]
    position: Option<Map<String, Value>>,
    #[serde(default)]
    stats: Option<Map<String, Value>>,
    #[serde(default)]
    wake_at: Option<f64>,
    #[serde(default)]
    bar: Option<Bar>,
    /// Channel up and down can be done here.
    #[serde(default)]
    zap: Option<watch_zap::Zap>,
}

impl Play {
    /// The video filled the window.
    pub fn fills_window(&self) -> bool {
        self.filled
    }

    /// It did so without fullscreen as well.
    fn window_filled(&self) -> bool {
        self.window_filled
    }
}

/// A channel tuned without the page, until mpv has opened it.
#[derive(Clone, Copy, PartialEq)]
enum Opening {
    No,
    /// mpv is being told.
    Asked,
    Since(Instant),
}

struct Watch {
    play: Play,
    opening: Opening,
    /// Where the item was when mpv last played it: one that has died says 0.
    at: f64,
    /// Whole second last saved.
    saved: i64,
    /// Seconds watched and not yet in the watch log.
    watched: u32,
    /// The window as the page has to find it.
    fullscreen: bool,
    /// What only the page can do, for the one that opens.
    ask: Value,
}

/// How the page that opens finds the player.
pub struct Left {
    pub time: f64,
    pub fullscreen: bool,
    pub ask: Value,
    /// The channel tuned meanwhile, and whether mpv is still opening it.
    pub channel: Option<(watch_zap::Landed, bool)>,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);
/// The last click on the video: when, and whether it was paused before.
static CLICKED: Mutex<Option<(Instant, bool)>> = Mutex::new(None);
/// How long the double click that follows it may take.
const DOUBLE_CLICK: Duration = Duration::from_millis(600);
/// A page opens over the video: until it takes over, the video stays on top.
static ON_TOP: AtomicBool = AtomicBool::new(false);
/// Main window message: lift the video ([`ON_TOP`]).
const LIFT: u32 = WM_APP + 0x51;
const LIFT_TIMER: usize = 0x7774;
/// The main window's keys come here only while there is no page.
static KEYS: AtomicBool = AtomicBool::new(false);
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// A video fills the window without a page.
pub fn fills_window() -> bool {
    WATCH.lock().as_ref().is_some_and(|w| w.play.filled)
}

pub fn core(app: &AppHandle) -> Option<(Arc<AppState>, Arc<RpcRouter>)> {
    Some((
        Arc::clone(app.try_state::<Arc<AppState>>()?.inner()),
        Arc::clone(app.try_state::<Arc<RpcRouter>>()?.inner()),
    ))
}

/// mpv holds an item that can go on without the page.
pub fn can_start(app: &AppHandle) -> bool {
    core(app).is_some_and(|(state, _)| running(&embedded::state(&state)))
}

fn running(st: &MpvState) -> bool {
    st.attached && st.loaded && st.error.is_none()
}

/// The catalog item that plays without a page.
pub fn item() -> Option<ItemRef> {
    let watch = WATCH.lock();
    let stats = watch.as_ref()?.play.stats.as_ref()?;
    serde_json::from_value(stats.get("ref")?.clone()).ok()
}

/// The page has closed: takes over until [`stop`].
pub fn start(app: &AppHandle, mut play: Play) {
    let _ = APP.set(app.clone());
    let zap = play.zap.take().zip(play.bar.clone());
    *WATCH.lock() = Some(Watch {
        play,
        opening: Opening::No,
        at: core(app).map_or(0.0, |(state, _)| embedded::state(&state).time_pos),
        saved: -1,
        watched: 0,
        fullscreen: is_fullscreen(app),
        ask: Value::Null,
    });
    fill(app);
    take_keys(app);
    show_bar(app);
    if let Some((zap, bar)) =
        zap.filter(|_| core(app).is_some_and(|(s, _)| watch_zap::can_tune(&s)))
    {
        watch_zap::start(app, zap, bar);
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut played = 0;
        let mut still = (0, -1.0);
        loop {
            tokio::time::sleep(TICK).await;
            let Some(wake_at) = WATCH.lock().as_ref().map(|w| w.play.wake_at) else {
                return;
            };
            next_programme(&app);
            let Some((state, _)) = core(&app) else {
                return;
            };
            let st = embedded::state(&state);
            if opening(&state, &st) {
                continue;
            }
            if !running(&st) || wake_at.is_some_and(|at| st.time_pos >= at) {
                tracing::info!("opening the page again for the player");
                crate::page_sleep::wake(&app);
                return;
            }
            if let Some(w) = WATCH.lock().as_mut() {
                w.at = st.time_pos;
            }
            still = if st.paused || st.time_pos != still.1 {
                (0, st.time_pos)
            } else {
                (still.0 + 1, still.1)
            };
            if still.0 >= STALLED {
                tracing::info!("the video stands still; opening the page again");
                crate::page_sleep::wake(&app);
                return;
            }
            if st.paused || st.buffering == Some(true) {
                continue;
            }
            played += 1;
            if let Some(w) = WATCH.lock().as_mut() {
                w.watched += 1;
            }
            if played % SAVE_EVERY == 0 {
                // Not waited for: an import can hold the database for a while.
                let (app, log) = (app.clone(), played % LOG_EVERY == 0);
                tauri::async_runtime::spawn(async move { save(&app, log).await });
            }
        }
    });
}

/// Saves the position and, with `log`, the time watched since the last entry.
async fn save(app: &AppHandle, log: bool) {
    let Some((state, router)) = core(app) else {
        return;
    };
    let st = embedded::state(&state);
    let mut calls = Vec::new();
    if let Some(w) = WATCH.lock().as_mut() {
        let at = w.position(&st);
        calls = due(w, at, log);
    }
    send(&state, &router, calls).await;
}

async fn send(state: &Arc<AppState>, router: &RpcRouter, calls: Vec<(&'static str, Value)>) {
    for (cmd, args) in calls {
        if let Err(err) = router.dispatch(Arc::clone(state), cmd, args).await {
            tracing::warn!(cmd, code = ?err.code, "could not save playback without the page");
        }
    }
}

impl Watch {
    fn position(&self, st: &MpvState) -> f64 {
        if running(st) {
            st.time_pos
        } else {
            self.at
        }
    }
}

fn due(w: &mut Watch, at: f64, log: bool) -> Vec<(&'static str, Value)> {
    let mut calls = Vec::new();
    let second = at.floor() as i64;
    if let Some(args) = w
        .play
        .position
        .as_ref()
        .filter(|_| second > 0 && second != w.saved)
    {
        let mut args = args.clone();
        args.insert("positionSeconds".into(), json!(second));
        w.saved = second;
        calls.push(("positions.set", Value::Object(args)));
    }
    if let Some(args) = w.play.stats.as_ref().filter(|_| log && w.watched > 0) {
        let mut args = args.clone();
        args.insert("seconds".into(), json!(w.watched));
        args.insert(
            "day".into(),
            json!(chrono::Local::now().format("%Y-%m-%d").to_string()),
        );
        w.watched = 0;
        calls.push(("stats.record", Value::Object(args)));
    }
    calls
}

/// A channel tuned here is still opening. Once it is open its subtitles go on
/// where the settings ask for them, as in the page.
fn opening(state: &Arc<AppState>, st: &MpvState) -> bool {
    let since = match WATCH.lock().as_mut() {
        Some(w) if w.opening == Opening::Asked => return true,
        Some(w) => match std::mem::replace(&mut w.opening, Opening::No) {
            Opening::Since(t) if !st.loaded => {
                w.opening = Opening::Since(t);
                t
            }
            Opening::Since(_) => {
                let mut subs = st
                    .tracks
                    .iter()
                    .filter(|t| t.track_type == MpvTrackType::Sub);
                let first = subs.clone().next().map(|t| t.id);
                let id = first.filter(|_| !subs.any(|t| t.selected));
                if let Some(id) = id.filter(|_| state.settings.read().show_captions) {
                    property(vec![("sid", json!(id))]);
                }
                return false;
            }
            _ => return false,
        },
        None => return false,
    };
    st.attached && st.error.is_none() && since.elapsed() < SLOW_START
}

/// Plays another channel. What was watched until now goes to the one before.
pub async fn tune(app: &AppHandle, source: &PlayerSource) -> CoreResult<()> {
    let Some((state, router)) = core(app) else {
        return Ok(());
    };
    let at = embedded::state(&state).time_pos;
    let mut calls = Vec::new();
    if let Some(w) = WATCH.lock().as_mut() {
        calls = due(w, at, true);
        w.play.stats = watch_zap::Landed::stats(source).as_object().cloned();
        w.opening = Opening::Asked;
    }
    let loaded = embedded::load(&state, source).await;
    if let Some(w) = WATCH.lock().as_mut() {
        w.opening = Opening::Since(Instant::now());
    }
    // Not waited for: an import may keep the database for a while.
    tauri::async_runtime::spawn(async move { send(&state, &router, calls).await });
    loaded
}

/// The controls name another channel, and show for it.
pub fn show_channel(app: &AppHandle, bar: Bar) {
    let info = bar.info(now());
    if let Some(w) = WATCH.lock().as_mut() {
        w.play.bar = Some(bar);
    }
    let _ = app.run_on_main_thread(move || {
        player_bar::set_info(info);
        player_bar::poke();
    });
}

/// Ends the stand-in after a last save, for the page that opens. `None` when
/// nothing played. The controls stay until that page shows its own
/// ([`page_took_over`]). The save is waited for up to `wait` and goes on after
/// that: an import can hold the database for half a minute.
pub async fn stop(app: &AppHandle, wait: Duration) -> Option<Left> {
    if WATCH.lock().is_none() {
        return None;
    }
    let zapped = watch_zap::finish().await;
    let mut w = WATCH.lock().take()?;
    KEYS.store(false, Ordering::SeqCst);
    if let Some((state, router)) = core(app) {
        let at = w.position(&embedded::state(&state));
        let calls = due(&mut w, at, true);
        let saving = tauri::async_runtime::spawn(async move {
            send(&state, &router, calls).await;
        });
        let _ = tokio::time::timeout(wait, saving).await;
    }
    let late = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(BAR_LINGER).await;
        if WATCH.lock().is_none() {
            hide_bar(&late);
        }
    });
    let (state, _) = core(app)?;
    let st = embedded::state(&state);
    let opening = st.attached && !st.loaded && st.error.is_none();
    Some(Left {
        time: w.position(&st),
        fullscreen: w.fullscreen,
        ask: if w.ask.is_null() { zapped.ask } else { w.ask },
        channel: zapped.landed.map(|l| (l, opening)),
    })
}

/// `invoke('page_took_over')`: the page plays the video now.
#[tauri::command]
pub fn page_took_over(app: AppHandle) {
    ON_TOP.store(false, Ordering::SeqCst);
    hide_bar(&app);
}

fn hide_bar(app: &AppHandle) {
    let _ = app.run_on_main_thread(player_bar::hide);
}

fn is_fullscreen(app: &AppHandle) -> bool {
    app.get_window(MAIN_WINDOW)
        .is_some_and(|w| w.is_fullscreen().unwrap_or(false))
}

fn now() -> f64 {
    chrono::Utc::now().timestamp_millis() as f64 / 1000.0
}

fn bar_state(st: &MpvState, fullscreen: bool) -> BarState {
    BarState {
        paused: st.paused,
        buffering: st.buffering == Some(true) || !st.loaded,
        time: st.time_pos,
        duration: st.duration,
        seekable: st.seekable.map(|r| (r.start, r.end)),
        volume: st.volume,
        muted: st.muted,
        fullscreen,
    }
}

fn show_bar(app: &AppHandle) {
    let Some((info, fullscreen)) = WATCH.lock().as_ref().and_then(|w| {
        let bar = w.play.bar.as_ref().filter(|_| w.play.filled)?;
        Some((bar.info(now()), w.fullscreen))
    }) else {
        return;
    };
    let Some((state, _)) = core(app) else {
        return;
    };
    let Some(Ok(hwnd)) = app.get_window(MAIN_WINDOW).map(|w| w.hwnd()) else {
        return;
    };
    let hwnd = hwnd.0 as isize;
    let _ = app.run_on_main_thread(move || {
        let st = bar_state(&embedded::state(&state), fullscreen);
        if let Err(err) = player_bar::show(hwnd, info, st, Box::new(act)) {
            // Without controls of its own the video needs the page's.
            tracing::warn!(err, "native player controls unavailable");
            wake();
        }
    });
}

/// mpv reported something (four times a second).
pub fn on_state(app: &AppHandle, payload: &Value) {
    let Some(fullscreen) = WATCH.lock().as_ref().map(|w| w.fullscreen) else {
        return;
    };
    if let Ok(st) = serde_json::from_value::<MpvState>(payload.clone()) {
        tell_remote(app, &st);
        let _ = app.run_on_main_thread(move || player_bar::update(bar_state(&st, fullscreen)));
    }
}

/// Keeps what the phone remote shows right, as the page's reports did
/// (features/player/remote.ts, useRemoteBridge.ts).
fn tell_remote(app: &AppHandle, st: &MpvState) {
    let Some((state, _)) = core(app) else {
        return;
    };
    let hub = iptv_core::remote::hub(&state);
    let Some((before, _)) = hub.status() else {
        return;
    };
    let mut status = before.clone();
    status.volume = Some(st.volume.round());
    status.muted = Some(st.muted);
    let on_air = WATCH
        .lock()
        .as_ref()
        .and_then(|w| w.play.bar.as_ref()?.on_air(now()).map(str::to_owned));
    status.epg_now = on_air.or(status.epg_now);
    if status != before {
        hub.set_status(status);
    }
}

/// A command from the phone (`remote.command`) that needs no page. False for
/// the others: channels and Stop.
pub fn remote(payload: &Value) -> bool {
    if WATCH.lock().is_none() {
        return false;
    }
    let number = |key: &str| payload.get(key).and_then(Value::as_f64);
    let volume = || {
        let (state, _) = APP.get().and_then(core)?;
        Some(embedded::state(&state).volume)
    };
    let command = payload.get("command").and_then(Value::as_str);
    let Some(action) = remote_action(command.unwrap_or(""), number, volume) else {
        return false;
    };
    // Without the controls there is no native tuner: the page takes the command.
    let zap = matches!(action, BarAction::ChannelUp | BarAction::ChannelDown);
    if zap && !fills_window() {
        return false;
    }
    act(action);
    poke();
    true
}

/// As `bindRemote` (features/player/remote.ts) does it.
fn remote_action(
    command: &str,
    number: impl Fn(&str) -> Option<f64>,
    volume: impl Fn() -> Option<f64>,
) -> Option<BarAction> {
    let level = |v: f64| BarAction::SetVolume(v.clamp(0.0, 100.0));
    Some(match command {
        "volumeUp" => level(volume()? + WHEEL_STEP),
        "volumeDown" => level(volume()? - WHEEL_STEP),
        "setVolume" => {
            let to = number("level")?;
            level(if to > 1.0 { to } else { to * 100.0 })
        }
        "mute" => BarAction::ToggleMute,
        "togglePlay" => BarAction::TogglePause,
        "channelUp" => BarAction::ChannelUp,
        "channelDown" => BarAction::ChannelDown,
        "seekBy" => BarAction::SeekBy(number("seconds")?),
        _ => return None,
    })
}

/// The controls name the programme on air; the next one may have begun.
fn next_programme(app: &AppHandle) {
    let info = WATCH
        .lock()
        .as_ref()
        .and_then(|w| w.play.bar.as_ref().map(|b| b.info(now())));
    if let Some(info) = info {
        let _ = app.run_on_main_thread(move || {
            if player_bar::is_shown() {
                player_bar::set_info(info);
            }
        });
    }
}

/// Mouse over the video itself, as the page's player takes it. True when it
/// was dealt with; a right click opens the page's menu.
pub fn on_video(kind: &str, payload: &Value) -> bool {
    if !fills_window() {
        return false;
    }
    match kind {
        "mpv.click" => {
            let paused = APP
                .get()
                .and_then(core)
                .map(|(s, _)| embedded::state(&s).paused);
            *CLICKED.lock() = paused.map(|paused| (Instant::now(), paused));
            act(BarAction::TogglePause);
        }
        "mpv.dblclick" => {
            // Its first click came alone and changed the play state: put it back.
            let first = CLICKED.lock().take();
            if let Some((_, paused)) = first.filter(|(at, _)| at.elapsed() < DOUBLE_CLICK) {
                property(vec![("pause", json!(paused))]);
            }
            act(BarAction::ToggleFullscreen);
        }
        "mpv.wheel" => {
            let delta = payload.get("delta").and_then(Value::as_f64).unwrap_or(0.0);
            let volume = APP.get().and_then(core).map(|(s, _)| embedded::state(&s));
            if let Some(st) = volume {
                act(BarAction::SetVolume(
                    (st.volume + delta.clamp(-4.0, 4.0) * WHEEL_STEP).clamp(0.0, 100.0),
                ));
            }
        }
        _ => return false,
    }
    poke();
    true
}

fn poke() {
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(player_bar::poke);
    }
}

/// Does what was pressed, natively or by opening the page for it.
fn act(action: BarAction) {
    if WATCH.lock().is_none() {
        return;
    }
    let set = |name: &'static str, value: Value| property(vec![(name, value)]);
    match action {
        BarAction::TogglePause => {
            if let Some((state, _)) = APP.get().and_then(core) {
                set("pause", json!(!embedded::state(&state).paused));
            }
        }
        BarAction::SeekTo(at) => seek(at, "absolute"),
        BarAction::SeekBy(by) => seek(by, "relative"),
        BarAction::GoLive => {
            let edge = APP
                .get()
                .and_then(core)
                .and_then(|(state, _)| embedded::state(&state).seekable);
            if let Some(range) = edge {
                seek(range.end - 1.0, "absolute");
            }
        }
        BarAction::SetVolume(v) if v > 0.0 => {
            property(vec![("volume", json!(v)), ("mute", json!(false))]);
        }
        BarAction::SetVolume(v) => set("volume", json!(v)),
        BarAction::ToggleMute => {
            if let Some((state, _)) = APP.get().and_then(core) {
                set("mute", json!(!embedded::state(&state).muted));
            }
        }
        BarAction::ToggleFullscreen => toggle_fullscreen(),
        BarAction::ChannelUp if watch_zap::press(Step::Up, false) => {}
        BarAction::ChannelDown if watch_zap::press(Step::Down, false) => {}
        BarAction::ChannelUp => wake_for(json!({"ctl": "channel-up"})),
        BarAction::ChannelDown => wake_for(json!({"ctl": "channel-down"})),
        BarAction::Page(PageAsk::LastChannel) if watch_zap::last_channel() => {}
        BarAction::Page(ask) => wake_for(page_ask(ask)),
        BarAction::Back => {
            if let Some(app) = APP.get().filter(|a| is_fullscreen(a)) {
                set_fullscreen(app, false);
            }
            wake_for(json!({"ctl": "leave"}));
        }
    }
}

fn property(values: Vec<(&'static str, Value)>) {
    let Some((state, _)) = APP.get().and_then(core) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        for (name, value) in values {
            if let Err(err) = embedded::set_property(&state, name, value).await {
                tracing::debug!(%err, name, "mpv did not take a property");
            }
        }
    });
}

fn seek(to: f64, how: &'static str) {
    let Some((state, _)) = APP.get().and_then(core) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let _ = embedded::command(&state, vec![json!("seek"), json!(to), json!(how)]).await;
    });
}

/// Out of fullscreen it is the full window again; a video that was small in
/// its page before goes back there.
fn toggle_fullscreen() {
    let Some(app) = APP.get() else {
        return;
    };
    let on = !is_fullscreen(app);
    set_fullscreen(app, on);
    let was_small = WATCH
        .lock()
        .as_ref()
        .is_some_and(|w| !w.play.window_filled());
    if !on && was_small {
        wake();
    }
}

fn set_fullscreen(app: &AppHandle, on: bool) {
    if let Some(w) = WATCH.lock().as_mut() {
        w.fullscreen = on;
    }
    if let Some(window) = app.get_window(MAIN_WINDOW) {
        let _ = window.set_fullscreen(on);
    }
}

fn wake_for(ask: Value) {
    if let Some(w) = WATCH.lock().as_mut() {
        w.ask = ask;
    }
    wake();
}

/// Puts the video over the whole window, above a page that just opened too.
pub fn fill(app: &AppHandle) {
    let Some(window) = app.get_window(MAIN_WINDOW) else {
        return;
    };
    let (Ok(size), Ok(scale)) = (window.inner_size(), window.scale_factor()) else {
        return;
    };
    let Some((state, _)) = core(app).filter(|_| size.width > 0) else {
        return;
    };
    let bounds = Bounds {
        x: 0,
        y: 0,
        width: (f64::from(size.width) / scale).ceil() as i32,
        height: (f64::from(size.height) / scale).ceil() as i32,
    };
    tauri::async_runtime::spawn(async move {
        let _ = embedded::set_bounds(&state, bounds, Vec::new()).await;
    });
}

pub fn wake() {
    if let Some(app) = APP.get() {
        crate::page_sleep::wake(app);
    }
}

/// Keys go to the main window once the page is gone.
fn take_keys(app: &AppHandle) {
    let Some(window) = app.get_window(MAIN_WINDOW) else {
        return;
    };
    let Ok(raw) = window.hwnd().map(|h| h.0 as isize) else {
        return;
    };
    KEYS.store(true, Ordering::SeqCst);
    let _ = window.run_on_main_thread(move || {
        let hwnd = HWND(raw as *mut core::ffi::c_void);
        // SAFETY: the main window's handle on its owning thread; the
        // procedure lives for the whole process, and setting the same
        // subclass twice only updates it.
        unsafe {
            let _ = SetWindowSubclass(hwnd, Some(keys_proc), SUBCLASS_ID, 0);
            if GetForegroundWindow() == hwnd {
                let _ = SetFocus(Some(hwnd));
            }
        }
    });
}

/// Keeps the video above a page that opens now, until the page takes over (or
/// for a few seconds).
pub fn stay_on_top(app: &AppHandle) {
    let Some(Ok(hwnd)) = app.get_window(MAIN_WINDOW).map(|w| w.hwnd()) else {
        return;
    };
    let raw = hwnd.0 as isize;
    ON_TOP.store(true, Ordering::SeqCst);
    let _ = app.run_on_main_thread(move || {
        // SAFETY: a timer on the main window, on its own thread.
        unsafe { SetTimer(Some(HWND(raw as *mut _)), LIFT_TIMER, 10, None) };
    });
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(BAR_LINGER).await;
        ON_TOP.store(false, Ordering::SeqCst);
    });
}

fn lift(main: HWND, again: bool) {
    if !ON_TOP.load(Ordering::SeqCst) {
        return;
    }
    // SAFETY: plain window calls on the thread that owns both windows.
    unsafe {
        let video = FindWindowExW(Some(main), None, crate::mpv_window::CLASS_NAME, None);
        if let Ok(video) = video {
            if GetWindow(video, GW_HWNDPREV).is_ok() {
                let keep = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE;
                let _ = SetWindowPos(video, Some(HWND_TOP), 0, 0, 0, 0, keep);
            }
        }
        if again {
            let _ = PostMessageW(Some(main), LIFT, WPARAM(0), LPARAM(0));
        }
    }
}

unsafe extern "system" fn keys_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    match msg {
        // The new page's window appears above the video, and is put there once
        // more right after: lift the video now, and before anything is painted.
        WM_PARENTNOTIFY if (wparam.0 & 0xffff) as u32 == WM_CREATE => lift(hwnd, true),
        LIFT => lift(hwnd, false),
        WM_TIMER if wparam.0 == LIFT_TIMER => {
            lift(hwnd, false);
            if !ON_TOP.load(Ordering::SeqCst) {
                // SAFETY: our own timer on this window.
                unsafe {
                    let _ = KillTimer(Some(hwnd), LIFT_TIMER);
                }
            }
            return LRESULT(0);
        }
        WM_KEYDOWN | WM_SYSKEYDOWN if KEYS.load(Ordering::SeqCst) => {
            let vk = wparam.0 as u32;
            // SAFETY: reads this thread's key state.
            let down = |key: u16| unsafe { GetKeyState(i32::from(key)) } < 0;
            let (ctrl, shift, alt) = (down(VK_CONTROL.0), down(VK_SHIFT.0), down(VK_MENU.0));
            // Bit 30: the key was down already, so this is a repeat.
            let repeat = lparam.0 & (1 << 30) != 0;
            let result = if fills_window() {
                player_bar::action_for_key(vk, ctrl, shift, alt)
            } else {
                KeyResult::WakePage(None)
            };
            if result != KeyResult::Ignore && (!repeat || result.repeats()) {
                match result {
                    KeyResult::Action(BarAction::ChannelUp) if repeat => {
                        watch_zap::press(Step::Up, true);
                    }
                    KeyResult::Action(BarAction::ChannelDown) if repeat => {
                        watch_zap::press(Step::Down, true);
                    }
                    KeyResult::Action(action) => {
                        act(action);
                        player_bar::poke();
                    }
                    KeyResult::WakePage(Some(ask)) => act(BarAction::Page(ask)),
                    KeyResult::WakePage(None) => match page_key(vk, ctrl, shift, alt) {
                        Value::Null => {}
                        key => wake_for(key),
                    },
                    KeyResult::Ignore => {}
                }
                return LRESULT(0);
            }
        }
        WM_NCDESTROY => {
            // SAFETY: removing our own subclass on the owning thread.
            unsafe {
                let _ = RemoveWindowSubclass(hwnd, Some(keys_proc), SUBCLASS_ID);
            }
        }
        _ => {}
    }
    // SAFETY: plain forwarding to the next window procedure.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn watch(play: Value) -> Watch {
        Watch {
            play: serde_json::from_value(play).unwrap(),
            opening: Opening::No,
            at: 0.0,
            saved: -1,
            watched: 60,
            fullscreen: false,
            ask: Value::Null,
        }
    }

    #[test]
    fn a_film_saves_its_position_once_a_second_and_its_watch_time() {
        let mut w = watch(json!({
            "filled": true, "wakeAt": 100.0,
            "position": {"ref": {"itemId": "1"}, "durationSeconds": 220},
            "stats": {"title": "Film"},
        }));
        let calls = due(&mut w, 12.7, true);
        assert_eq!(calls[0].0, "positions.set");
        assert_eq!(calls[0].1["positionSeconds"], json!(12));
        assert_eq!(calls[0].1["durationSeconds"], json!(220));
        assert_eq!(calls[1].0, "stats.record");
        assert_eq!(calls[1].1["seconds"], json!(60));
        assert!(due(&mut w, 12.9, true).is_empty(), "nothing new");
    }

    #[test]
    fn the_phone_sets_the_volume_as_in_the_page() {
        let run = |command: &str, value: Option<f64>, volume: f64| {
            remote_action(command, |_| value, || Some(volume))
        };
        let level = |action: Option<BarAction>| match action {
            Some(BarAction::SetVolume(v)) => v,
            _ => -1.0,
        };
        assert_eq!(level(run("volumeUp", None, 98.0)), 100.0);
        assert_eq!(level(run("volumeDown", None, 40.0)), 35.0);
        assert_eq!(level(run("setVolume", Some(0.5), 0.0)), 50.0);
        assert_eq!(level(run("setVolume", Some(30.0), 0.0)), 30.0);
        assert_eq!(run("channelUp", None, 50.0), Some(BarAction::ChannelUp));
        assert!(run("stop", None, 50.0).is_none(), "the page's");
    }

    #[test]
    fn an_mpv_that_died_does_not_send_the_film_back_to_its_start() {
        let mut w = watch(json!({"filled": true}));
        w.at = 304.0;
        let mut st = MpvState {
            attached: true,
            loaded: true,
            time_pos: 305.0,
            ..Default::default()
        };
        assert_eq!(w.position(&st), 305.0);
        (st.attached, st.loaded, st.time_pos) = (false, false, 0.0);
        assert_eq!(w.position(&st), 304.0);
    }

    #[test]
    fn live_keeps_no_position() {
        let mut w = watch(json!({"filled": false, "stats": {"title": "News"}}));
        assert!(due(&mut w, 40.0, false).is_empty());
        assert_eq!(due(&mut w, 40.0, true).len(), 1);
    }
}
