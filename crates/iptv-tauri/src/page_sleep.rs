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
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, PhysicalSize};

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
        let minimized = app
            .get_window(MAIN_WINDOW)
            .is_some_and(|w| w.is_minimized().unwrap_or(false));
        let may = match &play {
            Some(play) => (minimized || play.fills_window()) && watch::can_start(&app),
            None => minimized,
        };
        let Some(page) = app.get_webview(MAIN_WINDOW).filter(|_| may) else {
            return;
        };
        {
            let mut state = STATE.lock();
            if !matches!(state.page, Page::Awake) {
                return;
            }
            state.page = Page::Asleep(place);
        }
        if let Err(err) = page.close() {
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
    let app = app.clone();
    // `add_child` waits for the main thread, which may be the caller.
    std::thread::spawn(move || {
        let mut place = place;
        let filled = watch::fills_window();
        if let Some(at) = tauri::async_runtime::block_on(watch::stop(&app)) {
            set_resume(&mut place, at);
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
    let Some(record) = place.pointer_mut("/session/player.resume") else {
        return;
    };
    let parsed = record
        .as_str()
        .and_then(|text| serde_json::from_str::<Value>(text).ok());
    if let Some(mut resume) = parsed.filter(Value::is_object) {
        resume["positionSeconds"] = at.into();
        *record = resume.to_string().into();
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
    if !is_asleep() {
        return false;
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
