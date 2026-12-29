//! Closes the page (and with it every WebView2 process) while the main window
//! is minimized, and opens it again where it was.
//!
//! WebView2 holds about 130 MB for a minimized window whatever the page does,
//! so the page goes away instead. The window, the core and everything it runs
//! (downloads, recordings, refreshes, the remote's server) stay.
//!
//! The page has the last word: after [`SLEEP_AFTER`] it gets `app.sleep`,
//! saves what is pending and answers with `page_sleep` and its place (path,
//! history state, sessionStorage), or stays quiet when it is playing or has a
//! dialog open, and is asked again later. [`wake`] opens a new page with that
//! place put back before its first script runs. Events only the page can act
//! on ([`WAKES`]) wake it; they, and what else it would have shown ([`keep`]),
//! are delivered once it listens. A page that does not come up is opened again.
#![cfg(windows)]

use iptv_core::events::AppEvent;
use parking_lot::Mutex;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, PhysicalSize};

use crate::page_picture;
use crate::pip_state::MAIN_WINDOW;
use crate::watch;

/// How long the window stays minimized before the page is asked to close
/// (shorter in debug builds, for testing).
const SLEEP_AFTER: Duration = Duration::from_secs(if cfg!(debug_assertions) { 3 } else { 20 });

/// How long until a page that stayed is asked again.
const ASK_AGAIN: Duration = Duration::from_secs(60);

/// Longest wait after the page's first render for its listeners
/// ([`page_listening`]) before the events held for it are delivered anyway.
const LISTEN_WAIT: Duration = Duration::from_secs(10);

/// How long WebView2 may take to start.
const OPEN_WAIT: Duration = Duration::from_secs(15);

/// How long an opened page may take to render before it is opened again.
const RENDER_WAIT: Duration = Duration::from_secs(10);

/// How long the page waits for the last save of what played without it.
const SAVE_WAIT: Duration = Duration::from_millis(300);

/// Tries to open the page before the user is asked.
const OPEN_TRIES: u32 = 3;

/// How often the player's connection is reported while there is no page
/// (`RENEW_MS` in features/player/playbackReport.ts; the core forgets a report
/// after 90 s).
const REPORT_EVERY: Duration = Duration::from_secs(30);

/// How long after an import ended its notice is still news.
const NEWS: Duration = Duration::from_secs(10);

/// Events nothing but the page handles. Reminders and links are also picked
/// up by a page that starts, so losing the replay would not lose them.
const WAKES: [&str; 7] = [
    "reminders.fire",
    "remote.command",
    "deeplink.open",
    "mpv.click",
    "mpv.dblclick",
    "mpv.wheel",
    "mpv.contextmenu",
];

/// Events the page shows or acts on whenever it opens next ([`keep`]).
const KEPT: [&str; 2] = ["parental.changed", "import.progress"];

#[derive(Default)]
enum Page {
    #[default]
    Awake,
    /// Closed, with the place to open it at.
    Asleep(Value),
    /// Opening; events to deliver once it has rendered.
    Waking,
}

/// An event for the page that opens next.
struct Held {
    event: AppEvent,
    at: Instant,
    /// The user was watching the app when it came.
    seen: bool,
}

struct State {
    page: Page,
    queued: Vec<Held>,
    /// The size to open at when the window is still minimized.
    size: Option<PhysicalSize<u32>>,
    /// The page was reopened, so it no longer follows the window by itself.
    reopened: bool,
    /// The page opened again does not listen yet.
    deaf: bool,
}

static STATE: Mutex<State> = Mutex::new(State {
    page: Page::Awake,
    queued: Vec::new(),
    size: None,
    reopened: false,
    deaf: false,
});

/// Bumped by every minimize and restore: an older countdown stops.
static ROUND: AtomicU64 = AtomicU64::new(0);

/// Bumped whenever the page closes: an older [`report`] stops.
static CLOSED: AtomicU64 = AtomicU64::new(0);

/// There is no page to answer (closed, or not rendered yet).
pub fn is_asleep() -> bool {
    !matches!(STATE.lock().page, Page::Awake)
}

/// The separate mpv and VLC processes started by the app that run now.
static EXTERNAL: Mutex<Vec<u64>> = Mutex::new(Vec::new());

fn external_runs() -> bool {
    !EXTERNAL.lock().is_empty()
}

/// How often the window is checked while one runs.
const COVER_CHECK: Duration = Duration::from_millis(700);
/// Checks in a row that find the window covered before the page may close.
const COVERED_CHECKS: u32 = 10;

/// Another app's window in front hides the whole main window: what of it is on
/// its screen, since a maximized window reaches a few pixels past the edges.
fn covered(app: &AppHandle) -> bool {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{
        GetMonitorInfoW, IntersectRect, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};
    let Some(own) = app.get_window(MAIN_WINDOW).and_then(|w| w.hwnd().ok()) else {
        return false;
    };
    let own = HWND(own.0);
    let (mut a, mut b, mut whole) = (RECT::default(), RECT::default(), RECT::default());
    let mut screen = MONITORINFO {
        cbSize: std::mem::size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    // SAFETY: read-only queries that accept any window handle.
    unsafe {
        let front = GetForegroundWindow();
        !front.is_invalid()
            && front != own
            && GetWindowRect(front, &mut a).is_ok()
            && GetWindowRect(own, &mut whole).is_ok()
            && GetMonitorInfoW(
                MonitorFromWindow(own, MONITOR_DEFAULTTONEAREST),
                &mut screen,
            )
            .as_bool()
            && IntersectRect(&mut b, &whole, &screen.rcMonitor).as_bool()
            && a.left <= b.left
            && a.top <= b.top
            && a.right >= b.right
            && a.bottom >= b.bottom
    }
}

/// Nobody can see the page.
fn unseen(app: &AppHandle) -> bool {
    let minimized = app
        .get_window(MAIN_WINDOW)
        .is_some_and(|w| w.is_minimized().unwrap_or(false));
    minimized || (external_runs() && covered(app))
}

/// A film plays in a separate player, usually over the app: the page closes
/// while that covers it and is back when the window shows again. Only then:
/// an app switched to for a moment should not cost the page.
fn external(app: &AppHandle, event: &AppEvent) {
    let pid = event.payload.get("pid").and_then(Value::as_u64);
    let pid = pid.unwrap_or(0);
    if event.payload.get("state").and_then(Value::as_str) != Some("started") {
        EXTERNAL.lock().retain(|p| *p != pid);
        if let Page::Asleep(place) = &mut STATE.lock().page {
            external_ended(place, pid);
        }
        if !external_runs() && is_asleep() && watch::item().is_none() {
            CLOSED.fetch_add(1, Ordering::SeqCst);
            let app = app.clone();
            tauri::async_runtime::spawn(async move { report_playing(&app, false).await });
        }
        return;
    }
    let first = {
        let mut runs = EXTERNAL.lock();
        runs.push(pid);
        runs.len() == 1
    };
    if !first {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut hidden = 0;
        loop {
            tokio::time::sleep(COVER_CHECK).await;
            let running = external_runs();
            if running && unseen(&app) {
                hidden += 1;
                if hidden % COVERED_CHECKS == 0 && !is_asleep() {
                    show_page(&app, false);
                    let _ = app.emit(
                        crate::APP_EVENT,
                        AppEvent::new("app.sleep", serde_json::json!({})),
                    );
                }
                continue;
            }
            if hidden >= COVERED_CHECKS && !unseen(&app) {
                show_page(&app, true);
                wake(&app);
            }
            hidden = 0;
            if !running {
                return;
            }
        }
    });
}

/// Takes a separate player that ended out of the closed page's record
/// (features/player/external.ts), and the record with the last one.
fn external_ended(place: &mut Value, pid: u64) {
    let Some(session) = place.get_mut("session").and_then(Value::as_object_mut) else {
        return;
    };
    let mut left = session
        .get("player.external")
        .and_then(Value::as_str)
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .unwrap_or_default();
    let runs = left.get_mut("runs").and_then(Value::as_array_mut);
    let more = runs.is_some_and(|runs| {
        runs.retain(|run| run.get("pid").and_then(Value::as_u64) != Some(pid));
        !runs.is_empty()
    });
    if more {
        session.insert("player.external".into(), left.to_string().into());
    } else {
        session.remove("player.external");
    }
}

/// The player's last report of the connection it holds
/// (features/player/playbackReport.ts), kept with the page's place.
static REPORT: Mutex<Option<Value>> = Mutex::new(None);

/// Tells the core which provider the player is connected to, or that it no
/// longer is, so a download does not take its connection.
async fn report_playing(app: &AppHandle, playing: bool) {
    let Some(mut args) = REPORT.lock().clone() else {
        return;
    };
    if !playing {
        args["sourceIds"] = serde_json::json!([]);
        *REPORT.lock() = None;
    }
    let (Some(state), Some(router)) = (
        app.try_state::<Arc<iptv_core::AppState>>(),
        app.try_state::<Arc<iptv_core::rpc::RpcRouter>>(),
    ) else {
        return;
    };
    let call = router.dispatch(Arc::clone(&state), "downloads.playback", args);
    if let Err(err) = call.await {
        tracing::warn!(code = ?err.code, "could not report playback without the page");
    }
}

/// The player goes to another provider without the page (`watch_zap`). Returns
/// once downloads from it have made room. Under the page's name, so the player
/// never counts twice.
pub async fn playing_from(app: &AppHandle, source_id: &str) {
    {
        let mut report = REPORT.lock();
        let args = report.get_or_insert_with(|| serde_json::json!({"clientId": "watch"}));
        args["sourceIds"] = serde_json::json!([source_id]);
    }
    report_playing(app, true).await;
}

/// The report the closed page left, when something plays.
fn playing_report(place: &Value) -> Option<Value> {
    place
        .pointer("/session/player.report")
        .and_then(Value::as_str)
        .and_then(|text| serde_json::from_str::<Value>(text).ok())
        .filter(|r| {
            let sources = r.get("sourceIds").and_then(Value::as_array);
            sources.is_some_and(|s| !s.is_empty())
        })
}

/// Goes on with the player's reports while the page is closed.
fn report(app: &AppHandle, last: Option<Value>) {
    let round = CLOSED.fetch_add(1, Ordering::SeqCst) + 1;
    let playing = last.is_some();
    *REPORT.lock() = last;
    if !playing {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        while CLOSED.load(Ordering::SeqCst) == round && is_asleep() {
            report_playing(&app, true).await;
            tokio::time::sleep(REPORT_EVERY).await;
        }
    });
}

fn show_page(app: &AppHandle, visible: bool) {
    if let Some(page) = app.get_webview_window(MAIN_WINDOW) {
        crate::memory::set_webview_visible(&page, visible);
    }
}

/// The main window was minimized: starts the countdown.
pub fn minimized(app: &AppHandle) {
    let round = ROUND.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SLEEP_AFTER).await;
        while ROUND.load(Ordering::SeqCst) == round && !is_asleep() {
            let _ = app.emit(
                crate::APP_EVENT,
                AppEvent::new("app.sleep", serde_json::json!({})),
            );
            tokio::time::sleep(ASK_AGAIN).await;
        }
    });
}

/// The main window shows (restored, focused, resized): the page opens again
/// if it was closed, and one opened by [`wake`] fills the window. A video that
/// fills the window goes on without the page.
pub fn shown(app: &AppHandle) {
    ROUND.fetch_add(1, Ordering::SeqCst);
    if watch::fills_window() {
        watch::fill(app);
    } else {
        wake(app);
    }
    let Some(size) = app
        .get_window(MAIN_WINDOW)
        .and_then(|w| w.inner_size().ok())
        .filter(|s| s.width > 0 && s.height > 0)
    else {
        return;
    };
    page_picture::seen(app, size);
    let reopened = {
        let mut state = STATE.lock();
        state.size = Some(size);
        state.reopened
    };
    if reopened {
        if let Some(page) = app.get_webview(MAIN_WINDOW) {
            let _ = page.set_size(size);
        }
    }
}

/// `invoke('page_sleep', { place, play })`: the page has saved and may close.
/// `place` is JSON the page made; it only ever goes back into the page.
/// `play`: embedded mpv goes on without the page (`watch`), also in a window
/// that shows when the video fills it.
#[tauri::command]
pub fn page_sleep(app: AppHandle, place: Value, play: Option<watch::Play>) {
    // Not from inside the page's own call.
    tauri::async_runtime::spawn(async move {
        // A video that fills the window stays in view; nothing to picture.
        let pictured = !play.as_ref().is_some_and(watch::Play::fills_window);
        if pictured && !is_asleep() {
            page_picture::take(&app).await;
        }
        let minimized = app
            .get_window(MAIN_WINDOW)
            .is_some_and(|w| w.is_minimized().unwrap_or(false));
        let may = match &play {
            Some(play) => (minimized || play.fills_window()) && watch::can_start(&app),
            None => unseen(&app),
        };
        let Some(page) = app.get_webview(MAIN_WINDOW).filter(|_| may) else {
            page_picture::page_stays(&app);
            if unseen(&app) {
                show_page(&app, false);
            }
            return;
        };
        let playing = playing_report(&place);
        {
            let mut state = STATE.lock();
            if !matches!(state.page, Page::Awake) {
                return;
            }
            // Notices that were up are said again by the page that opens.
            for told in place
                .get("notices")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
            {
                let event = AppEvent::new("import.progress", told.clone());
                keep(&mut state.queued, &event, true);
            }
            state.page = Page::Asleep(place);
        }
        if pictured {
            page_picture::hang(&app);
        }
        if let Err(err) = page.close() {
            page_picture::remove(&app);
            tracing::warn!(%err, "could not close the page of the minimized window");
            STATE.lock().page = Page::Awake;
            return;
        }
        report(&app, playing);
        tracing::info!(minimized, playing = play.is_some(), "page closed");
        if let Some(play) = play {
            watch::start(&app, play);
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
        crate::memory::trim_working_set();
    });
}

/// Opens the page again after [`page_sleep`]; does nothing otherwise.
pub fn wake(app: &AppHandle) {
    let place = {
        let mut state = STATE.lock();
        let Page::Asleep(place) = &mut state.page else {
            return;
        };
        let place = place.take();
        state.page = Page::Waking;
        state.deaf = true;
        LISTENING.store(false, Ordering::SeqCst);
        place
    };
    page_picture::opening(app);
    let app = app.clone();
    // `add_child` waits for the main thread, which may be the caller.
    std::thread::spawn(move || {
        let mut place = place;
        let filled = watch::fills_window();
        if filled {
            watch::stay_on_top(&app);
        }
        keep_volume(&app, &mut place);
        if !STATE.lock().queued.is_empty() {
            // The page loads its player, which most events are for, at once.
            place["session"]["tsrust.events"] = "1".into();
        }
        if let Some(left) = tauri::async_runtime::block_on(watch::stop(&app, SAVE_WAIT)) {
            if let Some((channel, opening)) = left.channel {
                channel.put(&mut place, opening);
            }
            set_resume(&mut place, left.time);
            set_adoption(&mut place, left.fullscreen);
            if !left.ask.is_null() {
                place["session"]["player.ask"] = left.ask.to_string().into();
            }
        }
        let window = app.get_window(MAIN_WINDOW).and_then(|w| w.hwnd().ok());
        let window = window.map_or(0, |h| h.0 as isize);
        let script = place.to_string();
        for attempt in 1..=OPEN_TRIES {
            let Some(opened) = open_in_time(&app, &script) else {
                tracing::error!("WebView2 does not answer; the app has to be restarted");
                give_up(&app, window, true);
                return;
            };
            match opened {
                Ok(()) => {
                    if filled {
                        // The new page lies above the video until the player places it.
                        watch::fill(&app);
                    }
                    if renders(&app) {
                        return;
                    }
                    tracing::error!(attempt, "the page opened again did not come up");
                    if let Some(page) = app.get_webview(MAIN_WINDOW) {
                        let _ = page.close();
                    }
                }
                Err(err) => tracing::error!(%err, attempt, "could not open the page again"),
            }
            std::thread::sleep(Duration::from_secs(1));
        }
        STATE.lock().page = Page::Asleep(place);
        give_up(&app, window, false);
    });
}

/// Waits for the page just opened to render. False when it does not, or when
/// its WebView2 is gone.
fn renders(app: &AppHandle) -> bool {
    let until = Instant::now() + RENDER_WAIT;
    let browser = browser_pid(app);
    while Instant::now() < until {
        std::thread::sleep(Duration::from_millis(100));
        if !matches!(STATE.lock().page, Page::Waking) {
            return true;
        }
        if browser.is_some_and(|pid| !runs(pid)) {
            return false;
        }
    }
    false
}

/// The process WebView2 shows the page with.
fn browser_pid(app: &AppHandle) -> Option<u32> {
    let (tx, rx) = std::sync::mpsc::channel();
    let page = app.get_webview(MAIN_WINDOW)?;
    let asked = page.with_webview(move |wv| {
        let mut pid = 0;
        // SAFETY: called on the webview's thread by `with_webview`; the
        // controller is alive for the call.
        let read = unsafe {
            let core = wv.controller().CoreWebView2();
            core.and_then(|c| c.BrowserProcessId(&mut pid))
        };
        let _ = tx.send(read.is_ok().then_some(pid));
    });
    asked.ok()?;
    rx.recv_timeout(Duration::from_secs(5)).ok()?
}

/// Process `pid` has not ended.
fn runs(pid: u32) -> bool {
    use windows::Win32::Foundation::{CloseHandle, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, PROCESS_SYNCHRONIZE,
    };
    // SAFETY: the handle is only waited on, for no time, and closed.
    unsafe {
        let Ok(process) = OpenProcess(PROCESS_SYNCHRONIZE, false, pid) else {
            return false;
        };
        let running = WaitForSingleObject(process, 0) == WAIT_TIMEOUT;
        let _ = CloseHandle(process);
        running
    }
}

/// [`open`], given up after [`OPEN_WAIT`]: when WebView2 dies while it starts,
/// Tauri waits for it on the main thread forever. `None` then.
fn open_in_time(app: &AppHandle, script: &str) -> Option<tauri::Result<()>> {
    let (tx, rx) = std::sync::mpsc::channel();
    let (app, script) = (app.clone(), script.to_string());
    std::thread::spawn(move || {
        let _ = tx.send(open(&app, &script));
    });
    rx.recv_timeout(OPEN_WAIT).ok()
}

/// The window would stay empty: says so and offers to start the app again.
/// `stuck`: the main thread will not come back, so nothing here may ask it.
fn give_up(app: &AppHandle, window: isize, stuck: bool) {
    use windows::core::w;
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        IsIconic, MessageBoxW, ShowWindowAsync, IDOK, MB_ICONERROR, MB_OKCANCEL, MB_SETFOREGROUND,
        MB_TOPMOST, SW_MINIMIZE,
    };
    let window = HWND(window as *mut core::ffi::c_void);
    // Until WebView2 answered after all.
    while is_asleep() {
        // SAFETY: the main window's handle; all three accept any handle from
        // any thread, and the strings are static.
        unsafe {
            if !IsIconic(window).as_bool() {
                let answer = MessageBoxW(
                    None,
                    w!("Tsrust IPTV could not show its window again.\n\nPress OK to restart it, or Cancel to minimize it. Downloads and recordings go on while it is minimized."),
                    w!("Tsrust IPTV"),
                    MB_ICONERROR | MB_OKCANCEL | MB_SETFOREGROUND | MB_TOPMOST,
                );
                if answer == IDOK {
                    crate::pip_state::persist_on_exit(app);
                    crate::shutdown(app);
                    tauri::process::restart(&app.env());
                }
                let _ = ShowWindowAsync(window, SW_MINIMIZE);
            }
        }
        // Otherwise the next time the window shows tries again.
        if !stuck {
            return;
        }
        std::thread::sleep(Duration::from_secs(1));
    }
}

/// The volume set without the page goes into the page's own record of it
/// (`VOLUME_KEY` in features/player/store.ts), which the new page starts with.
fn keep_volume(app: &AppHandle, place: &mut Value) {
    if watch::item().is_none() {
        return;
    }
    let Some(state) = app.try_state::<Arc<iptv_core::AppState>>() else {
        return;
    };
    let st = iptv_core::player::embedded::state(&state);
    if st.attached {
        let volume =
            serde_json::json!({"volume": (st.volume / 100.0).clamp(0.0, 1.0), "muted": st.muted});
        place["local"] = serde_json::json!({"player.volume": volume.to_string()});
    }
}

/// Moves the player's resume record (`ResumeRecord` in
/// features/player/store.ts, JSON in the page's sessionStorage) to `at`.
fn set_resume(place: &mut Value, at: f64) {
    edit(place, "player.resume", "positionSeconds", at.into());
}

/// Tells the page (`Adoption` in features/player/handover.ts) whether the
/// window is fullscreen now; it may have changed without the page.
fn set_adoption(place: &mut Value, fullscreen: bool) {
    edit(place, "player.adopt", "fullscreen", fullscreen.into());
}

/// Sets `field` of a record the page keeps as JSON text in sessionStorage.
pub fn edit(place: &mut Value, key: &str, field: &str, value: Value) {
    let Some(record) = place.get_mut("session").and_then(|s| s.get_mut(key)) else {
        return;
    };
    let parsed = record
        .as_str()
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    if let Some(mut object) = parsed.filter(Value::is_object) {
        object[field] = value;
        *record = object.to_string().into();
    }
}

/// `invoke('page_gesture')`: raises `tsrust:gesture` in the page as if the
/// user had pressed something. A page may only go fullscreen then, and the one
/// that takes over a fullscreen video has not seen the press that made it so.
#[tauri::command]
pub fn page_gesture(app: AppHandle) {
    let Some(page) = app.get_webview(MAIN_WINDOW) else {
        return;
    };
    let _ = page.with_webview(|wv| {
        use windows::core::w;
        // SAFETY: called on the webview's thread by `with_webview`; the
        // controller is alive for the call and no handler is passed.
        let sent = unsafe {
            wv.controller().CoreWebView2().and_then(|core| {
                core.CallDevToolsProtocolMethod(
                    w!("Runtime.evaluate"),
                    w!(r#"{"expression":"window.dispatchEvent(new Event('tsrust:gesture'))","userGesture":true}"#),
                    None,
                )
            })
        };
        if let Err(err) = sent {
            tracing::debug!(%err, "gesture not delivered to the page");
        }
    });
}

fn open(app: &AppHandle, place: &str) -> tauri::Result<()> {
    let window = app
        .get_window(MAIN_WINDOW)
        .ok_or(tauri::Error::WindowNotFound)?;
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .ok_or(tauri::Error::WindowNotFound)?;
    let size = window
        .inner_size()
        .ok()
        .filter(|s| s.width > 0 && s.height > 0)
        .or(STATE.lock().size)
        .unwrap_or(PhysicalSize::new(1280, 800));
    let builder = WebviewBuilder::from_config(config).initialization_script(restore_script(place));
    window.add_child(builder, LogicalPosition::new(0, 0), size)?;
    crate::memory::webview_opened();
    STATE.lock().reopened = true;
    tracing::info!("page opened again");
    Ok(())
}

/// Puts the page's place back before its own scripts run. Runs again on a
/// reload of the page, which has its place already.
fn restore_script(place: &str) -> String {
    format!(
        "(() => {{ try {{ if (window !== top || sessionStorage.getItem('tsrust.woken')) return; \
         const p = {place}; for (const [k, v] of Object.entries(p.session ?? {{}})) sessionStorage.setItem(k, v); \
         for (const [k, v] of Object.entries(p.local ?? {{}})) localStorage.setItem(k, v); \
         sessionStorage.setItem('tsrust.woken', '1'); \
         history.replaceState(p.state ?? null, '', p.path); }} catch {{}} }})();"
    )
}

/// The page opened last has called [`page_listening`].
static LISTENING: AtomicBool = AtomicBool::new(false);

/// `invoke('page_listening')`: the page has its player back and its listeners
/// on (src/shell/pageSleep.ts), so nothing sent to it is missed.
#[tauri::command]
pub fn page_listening() {
    LISTENING.store(true, Ordering::SeqCst);
}

/// The page has rendered (`reveal_window`): delivers what was held for it.
pub fn rendered(app: &AppHandle) {
    {
        let mut state = STATE.lock();
        if !matches!(state.page, Page::Waking) {
            return;
        }
        state.page = Page::Awake;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let until = Instant::now() + LISTEN_WAIT;
        while !LISTENING.load(Ordering::SeqCst) && Instant::now() < until {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        let queued = {
            let mut state = STATE.lock();
            state.deaf = false;
            std::mem::take(&mut state.queued)
        };
        for held in queued.into_iter().filter(is_news) {
            let _ = app.emit(crate::APP_EVENT, held.event);
        }
        // Opened under something that hides the window: the page is told, or
        // it would never close again.
        if unseen(&app) {
            show_page(&app, false);
        }
        // Woken by an event under a window that is still minimized.
        if let Some(w) = app.get_window(MAIN_WINDOW) {
            if w.is_minimized().unwrap_or(false) {
                minimized(&app);
            }
        }
    });
}

/// Whether a page that opens now still says it: an import that ended unseen
/// left a notice for a few seconds only, one that failed or runs on stays.
fn is_news(held: &Held) -> bool {
    let phase = held.event.payload.get("phase").and_then(Value::as_str);
    held.event.kind != "import.progress"
        || !matches!(phase, Some("done" | "cancelled"))
        || held.seen
        || held.at.elapsed() < NEWS
}

/// Holds an event for the page that opens next. Of those that report a state
/// only the last one counts.
fn keep(queued: &mut Vec<Held>, event: &AppEvent, seen: bool) {
    let source = event.payload.get("sourceId");
    match event.kind.as_str() {
        "parental.changed" => queued.retain(|h| h.event.kind != event.kind),
        "import.progress" => queued
            .retain(|h| h.event.kind != event.kind || h.event.payload.get("sourceId") != source),
        _ => {}
    }
    queued.push(Held {
        event: event.clone(),
        at: Instant::now(),
        seen,
    });
}

/// Parental controls lock again: a locked item that plays needs the page,
/// which asks for the PIN or stops it (features/player/parentalGuard.ts).
fn locked(app: &AppHandle, event: &AppEvent) {
    let is = |key: &str| event.payload.get(key).and_then(Value::as_bool);
    let item =
        watch::item().filter(|_| is("enabled") == Some(true) && is("unlocked") != Some(true));
    let (Some(item), Some(state)) = (item, app.try_state::<Arc<iptv_core::AppState>>()) else {
        return;
    };
    let (app, state) = (app.clone(), Arc::clone(&state));
    tauri::async_runtime::spawn(async move {
        let locked = iptv_core::parental::check(&state, vec![(item, None)]).await;
        if locked.is_ok_and(|refs| !refs.is_empty()) {
            wake(&app);
        }
    });
}

/// Keeps an event for a page that is closed or opening, waking it for those
/// in [`WAKES`]. True when the event was taken or has no one to go to.
pub fn hold(app: &AppHandle, event: &AppEvent) -> bool {
    if event.kind == "player.external" {
        external(app, event);
        // A page on its way already has its place, with this player in it.
        let mut state = STATE.lock();
        if matches!(state.page, Page::Waking) || state.deaf {
            keep(&mut state.queued, event, true);
            return true;
        }
    }
    if !is_asleep() {
        let mut state = STATE.lock();
        let held = state.deaf && (KEPT.contains(&&*event.kind) || WAKES.contains(&&*event.kind));
        if held {
            keep(&mut state.queued, event, true);
        }
        return held;
    }
    match event.kind.as_str() {
        "mpv.state" => watch::on_state(app, &event.payload),
        "remote.command" if watch::remote(&event.payload) => {}
        kind if KEPT.contains(&kind) => {
            keep(&mut STATE.lock().queued, event, watch::fills_window());
            if event.kind == "parental.changed" {
                locked(app, event);
            }
        }
        kind if watch::on_video(kind, &event.payload) => {}
        kind if WAKES.contains(&kind) => {
            keep(&mut STATE.lock().queued, event, true);
            wake(app);
        }
        _ => {}
    }
    true
}

#[cfg(test)]
mod tests {
    use super::{external_ended, is_news, keep, restore_script, set_resume, NEWS};
    use iptv_core::events::AppEvent;
    use serde_json::json;

    #[test]
    fn the_next_page_hears_what_is_still_news() {
        let mut queued = Vec::new();
        let import = |source: &str, phase: &str| {
            AppEvent::new(
                "import.progress",
                json!({"sourceId": source, "phase": phase}),
            )
        };
        keep(&mut queued, &import("a", "fetching"), false);
        keep(&mut queued, &import("a", "error"), false);
        keep(&mut queued, &import("b", "done"), false);
        keep(&mut queued, &import("c", "done"), true);
        keep(
            &mut queued,
            &AppEvent::new("remote.command", json!({"command": "channelUp"})),
            true,
        );
        keep(
            &mut queued,
            &AppEvent::new("remote.command", json!({"command": "channelUp"})),
            true,
        );
        for held in &mut queued {
            held.at = std::time::Instant::now().checked_sub(NEWS * 2).unwrap();
        }
        let said: Vec<_> = queued.iter().filter(|h| is_news(h)).collect();
        let phase = |i: usize| said[i].event.payload["phase"].clone();
        assert_eq!(said.len(), 4);
        assert_eq!((phase(0), phase(1)), (json!("error"), json!("done")));
        assert_eq!(
            said[1].event.payload["sourceId"], "c",
            "the user was watching"
        );
    }

    #[test]
    fn a_player_that_ends_leaves_the_others_on_record() {
        let runs = json!({"runs": [{"pid": 1}, {"pid": 2}]}).to_string();
        let mut place = json!({"session": {"player.external": runs}});
        external_ended(&mut place, 1);
        let left = place["session"]["player.external"].as_str().unwrap();
        assert_eq!(left, json!({"runs": [{"pid": 2}]}).to_string());
        external_ended(&mut place, 2);
        assert!(place["session"].get("player.external").is_none());
    }

    #[test]
    fn the_resume_record_moves_to_where_the_video_got_to() {
        let mut place = serde_json::json!({"session": {"player.resume": r#"{"source":{"url":"u"},"positionSeconds":5}"#}});
        set_resume(&mut place, 61.5);
        let text = place["session"]["player.resume"].as_str().unwrap();
        let record: serde_json::Value = serde_json::from_str(text).unwrap();
        assert_eq!(record["positionSeconds"], 61.5);
        assert_eq!(record["source"]["url"], "u");
        set_resume(&mut serde_json::json!({"session": {}}), 1.0);
    }

    #[test]
    fn the_place_goes_into_the_script_as_json() {
        let place = serde_json::json!({"path": "/s/a/live?q='\"", "state": null, "session": {"k": "</script>"}});
        let js = restore_script(&place.to_string());
        assert!(js.contains(&format!("const p = {place};")), "{js}");
        assert!(js.contains("if (window !== top"), "{js}");
    }
}
