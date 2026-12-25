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
//! on ([`WAKES`]) wake it and are delivered once it has rendered.
#![cfg(windows)]

use iptv_core::events::AppEvent;
use parking_lot::Mutex;
use serde_json::Value;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;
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

/// How long the page's listeners get after its first render before the events
/// that woke it are delivered.
const SETTLE: Duration = Duration::from_millis(600);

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

#[derive(Default)]
enum Page {
    #[default]
    Awake,
    /// Closed, with the place to open it at.
    Asleep(Value),
    /// Opening; events to deliver once it has rendered.
    Waking,
}

struct State {
    page: Page,
    queued: Vec<AppEvent>,
    /// The size to open at when the window is still minimized.
    size: Option<PhysicalSize<u32>>,
    /// The page was reopened, so it no longer follows the window by itself.
    reopened: bool,
}

static STATE: Mutex<State> = Mutex::new(State {
    page: Page::Awake,
    queued: Vec::new(),
    size: None,
    reopened: false,
});

/// Bumped by every minimize and restore: an older countdown stops.
static ROUND: AtomicU64 = AtomicU64::new(0);

/// There is no page to answer (closed, or not rendered yet).
pub fn is_asleep() -> bool {
    !matches!(STATE.lock().page, Page::Awake)
}

/// A separate mpv or VLC started by the app is running.
static EXTERNAL: AtomicBool = AtomicBool::new(false);
/// How often the window is checked while one runs.
const COVER_CHECK: Duration = Duration::from_millis(700);
/// Checks in a row that find the window covered before the page may close.
const COVERED_CHECKS: u32 = 10;

/// Another app's window in front hides the whole main window.
fn covered(app: &AppHandle) -> bool {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowRect};
    let Some(own) = app.get_window(MAIN_WINDOW).and_then(|w| w.hwnd().ok()) else {
        return false;
    };
    let own = HWND(own.0);
    let (mut a, mut b) = (RECT::default(), RECT::default());
    // SAFETY: read-only queries that accept any window handle.
    unsafe {
        let front = GetForegroundWindow();
        !front.is_invalid()
            && front != own
            && GetWindowRect(front, &mut a).is_ok()
            && GetWindowRect(own, &mut b).is_ok()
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
    minimized || (EXTERNAL.load(Ordering::SeqCst) && covered(app))
}

/// A film plays in a separate player, usually over the app: the page closes
/// while that covers it and is back when the window shows again. Only then:
/// an app switched to for a moment should not cost the page.
fn external(app: &AppHandle, event: &AppEvent) {
    if event.payload.get("state").and_then(Value::as_str) != Some("started") {
        EXTERNAL.store(false, Ordering::SeqCst);
        // The closed page's record of it (features/player/external.ts).
        if let Page::Asleep(place) = &mut STATE.lock().page {
            if let Some(session) = place.get_mut("session").and_then(Value::as_object_mut) {
                session.remove("player.external");
            }
        }
        return;
    }
    if EXTERNAL.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut hidden = 0;
        loop {
            tokio::time::sleep(COVER_CHECK).await;
            let running = EXTERNAL.load(Ordering::SeqCst);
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
        {
            let mut state = STATE.lock();
            if !matches!(state.page, Page::Awake) {
                return;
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
        place
    };
    page_picture::opening(app);
    let app = app.clone();
    // `add_child` waits for the main thread, which may be the caller.
    std::thread::spawn(move || {
        let mut place = place;
        let filled = watch::fills_window();
        if let Some(left) = tauri::async_runtime::block_on(watch::stop(&app)) {
            set_resume(&mut place, left.time);
            set_adoption(&mut place, left.fullscreen);
            if !left.ask.is_null() {
                place["session"]["player.ask"] = left.ask.to_string().into();
            }
        }
        if let Err(err) = open(&app, &place.to_string()) {
            tracing::error!(%err, "could not open the page again");
            STATE.lock().page = Page::Asleep(place);
            return;
        }
        if filled {
            // The new page lies above the video until the player places it.
            watch::fill(&app);
        }
    });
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
fn edit(place: &mut Value, key: &str, field: &str, value: Value) {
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
         sessionStorage.setItem('tsrust.woken', '1'); \
         history.replaceState(p.state ?? null, '', p.path); }} catch {{}} }})();"
    )
}

/// The page has rendered (`reveal_window`): delivers what woke it.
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
        tokio::time::sleep(SETTLE).await;
        let queued = std::mem::take(&mut STATE.lock().queued);
        for event in queued {
            let _ = app.emit(crate::APP_EVENT, event);
        }
        // Woken by an event under a window that is still minimized.
        if let Some(w) = app.get_window(MAIN_WINDOW) {
            if w.is_minimized().unwrap_or(false) {
                minimized(&app);
            }
        }
    });
}

/// Keeps an event for a page that is closed or opening, waking it for those
/// in [`WAKES`]. True when the event was taken or has no one to go to.
pub fn hold(app: &AppHandle, event: &AppEvent) -> bool {
    if event.kind == "player.external" {
        external(app, event);
    }
    if !is_asleep() {
        return false;
    }
    if event.kind == "mpv.state" {
        watch::on_state(app, &event.payload);
    } else if watch::on_video(&event.kind, &event.payload) {
        return true;
    }
    if WAKES.contains(&event.kind.as_str()) {
        STATE.lock().queued.push(event.clone());
        wake(app);
    }
    true
}

#[cfg(test)]
mod tests {
    use super::{restore_script, set_resume};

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
