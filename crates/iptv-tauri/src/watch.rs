//! Stands in for the page while embedded mpv plays without one.
//!
//! The page hands a playing item over and closes (`page_sleep`,
//! src/features/player/handover.ts); mpv and its window stay. This keeps the
//! video over the whole window, saves the position and the watch time as the
//! page did, and opens the page again when the user asks for something it
//! does not do, when playback fails or stops, and at `wakeAt`, shortly before
//! a film ends. The new page takes the running mpv over (`player.adopt`).
#![cfg(windows)]

use iptv_core::model::MpvState;
use iptv_core::player::{embedded, Bounds};
use iptv_core::rpc::RpcRouter;
use iptv_core::AppState;
use parking_lot::Mutex;
use serde::Deserialize;
use serde_json::{json, Map, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SetFocus, VK_CONTROL, VK_LWIN, VK_MEDIA_PLAY_PAUSE, VK_MENU, VK_RWIN, VK_SHIFT, VK_SPACE,
};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    GetCursorPos, GetForegroundWindow, WM_KEYDOWN, WM_NCDESTROY, WM_SYSKEYDOWN,
};

use crate::pip_state::MAIN_WINDOW;

const TICK: Duration = Duration::from_secs(1);
/// Seconds of playback between two saves of the position, as in the page.
const SAVE_EVERY: u32 = 5;
/// Seconds watched between two entries in the watch log.
const LOG_EVERY: u32 = 60;
/// Mouse travel in px that counts as the user, not a nudged desk.
const MOUSE_SLACK: i32 = 4;
const SUBCLASS_ID: usize = 0x7773;

/// What the page left: see `Handover` in handover.ts.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Play {
    filled: bool,
    #[serde(default)]
    position: Option<Map<String, Value>>,
    #[serde(default)]
    stats: Option<Map<String, Value>>,
    #[serde(default)]
    wake_at: Option<f64>,
}

impl Play {
    /// The video filled the window.
    pub fn fills_window(&self) -> bool {
        self.filled
    }
}

struct Watch {
    play: Play,
    /// Whole second last saved.
    saved: i64,
    /// Seconds watched and not yet in the watch log.
    watched: u32,
    cursor: Option<(i32, i32)>,
}

static WATCH: Mutex<Option<Watch>> = Mutex::new(None);
/// The main window's keys come here only while there is no page.
static KEYS: AtomicBool = AtomicBool::new(false);
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// A video fills the window without a page.
pub fn fills_window() -> bool {
    WATCH.lock().as_ref().is_some_and(|w| w.play.filled)
}

fn core(app: &AppHandle) -> Option<(Arc<AppState>, Arc<RpcRouter>)> {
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

/// The page has closed: takes over until [`stop`].
pub fn start(app: &AppHandle, play: Play) {
    let _ = APP.set(app.clone());
    *WATCH.lock() = Some(Watch {
        play,
        saved: -1,
        watched: 0,
        cursor: cursor(),
    });
    fill(app);
    take_keys(app);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut played = 0;
        loop {
            tokio::time::sleep(TICK).await;
            let Some(wake_at) = WATCH.lock().as_ref().map(|w| w.play.wake_at) else {
                return;
            };
            let Some((state, _)) = core(&app) else {
                return;
            };
            let st = embedded::state(&state);
            if !running(&st) || wake_at.is_some_and(|at| st.time_pos >= at) {
                tracing::info!("opening the page again for the player");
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
                save(&app, played % LOG_EVERY == 0).await;
            }
        }
    });
}

/// Saves the position and, with `log`, the time watched since the last entry.
async fn save(app: &AppHandle, log: bool) {
    let Some((state, router)) = core(app) else {
        return;
    };
    let at = embedded::state(&state).time_pos;
    let mut calls = Vec::new();
    if let Some(w) = WATCH.lock().as_mut() {
        calls = due(w, at, log);
    }
    for (cmd, args) in calls {
        if let Err(err) = router.dispatch(Arc::clone(&state), cmd, args).await {
            tracing::warn!(cmd, code = ?err.code, "could not save playback without the page");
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

/// Ends the stand-in after a last save; the position for the page's resume
/// record, when something played.
pub async fn stop(app: &AppHandle) -> Option<f64> {
    if WATCH.lock().is_none() {
        return None;
    }
    save(app, true).await;
    KEYS.store(false, Ordering::SeqCst);
    WATCH.lock().take()?;
    core(app).map(|(state, _)| embedded::state(&state).time_pos)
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

fn cursor() -> Option<(i32, i32)> {
    let mut p = POINT::default();
    // SAFETY: GetCursorPos writes into `p`.
    unsafe { GetCursorPos(&mut p) }.ok()?;
    Some((p.x, p.y))
}

/// The mouse moved over the video: its controls are in the page.
pub fn mouse_moved() {
    let away = {
        let watch = WATCH.lock();
        let Some(from) = watch.as_ref().and_then(|w| w.cursor) else {
            return;
        };
        cursor().is_some_and(|(x, y)| {
            (x - from.0).abs() > MOUSE_SLACK || (y - from.1).abs() > MOUSE_SLACK
        })
    };
    if away {
        wake();
    }
}

fn wake() {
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

unsafe extern "system" fn keys_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    match msg {
        WM_KEYDOWN | WM_SYSKEYDOWN if KEYS.load(Ordering::SeqCst) => {
            let vk = wparam.0 as u16;
            if vk == VK_SPACE.0 || vk == VK_MEDIA_PLAY_PAUSE.0 {
                toggle_pause();
                return LRESULT(0);
            }
            let modifier = [VK_CONTROL, VK_SHIFT, VK_MENU, VK_LWIN, VK_RWIN];
            if !modifier.iter().any(|m| m.0 == vk) && msg == WM_KEYDOWN {
                wake();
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

/// Pauses or plays without the page.
pub fn toggle_pause() {
    let Some((state, _)) = APP.get().and_then(core) else {
        return;
    };
    tauri::async_runtime::spawn(async move {
        let paused = embedded::state(&state).paused;
        let _ = embedded::set_property(&state, "pause", json!(!paused)).await;
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn watch(play: Value) -> Watch {
        Watch {
            play: serde_json::from_value(play).unwrap(),
            saved: -1,
            watched: 60,
            cursor: None,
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
    fn live_keeps_no_position() {
        let mut w = watch(json!({"filled": false, "stats": {"title": "News"}}));
        assert!(due(&mut w, 40.0, false).is_empty());
        assert_eq!(due(&mut w, 40.0, true).len(), 1);
    }
}
