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
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tauri::webview::WebviewBuilder;
use tauri::{AppHandle, Emitter, LogicalPosition, Manager, PhysicalSize};

use crate::pip_state::MAIN_WINDOW;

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
const WAKES: [&str; 3] = ["reminders.fire", "remote.command", "deeplink.open"];

#[derive(Default)]
enum Page {
    #[default]
    Awake,
    /// Closed, with the place to open it at.
    Asleep(String),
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
/// if it was closed, and one opened by [`wake`] fills the window.
pub fn shown(app: &AppHandle) {
    ROUND.fetch_add(1, Ordering::SeqCst);
    wake(app);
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

/// `invoke('page_sleep', { place })`: the page has saved and may close.
/// `place` is JSON the page made; it only ever goes back into the page.
#[tauri::command]
pub fn page_sleep(app: AppHandle, place: serde_json::Value) {
    // Not from inside the page's own call.
    tauri::async_runtime::spawn(async move {
        let minimized = app
            .get_window(MAIN_WINDOW)
            .is_some_and(|w| w.is_minimized().unwrap_or(false));
        let Some(page) = app.get_webview(MAIN_WINDOW).filter(|_| minimized) else {
            return;
        };
        {
            let mut state = STATE.lock();
            if !matches!(state.page, Page::Awake) {
                return;
            }
            state.page = Page::Asleep(place.to_string());
        }
        if let Err(err) = page.close() {
            tracing::warn!(%err, "could not close the page of the minimized window");
            STATE.lock().page = Page::Awake;
            return;
        }
        tracing::info!("page closed while minimized");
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
        let place = std::mem::take(place);
        state.page = Page::Waking;
        place
    };
    let app = app.clone();
    // `add_child` waits for the main thread, which may be the caller.
    std::thread::spawn(move || {
        if let Err(err) = open(&app, &place) {
            tracing::error!(%err, "could not open the page again");
            STATE.lock().page = Page::Asleep(place);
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
    use super::restore_script;

    #[test]
    fn the_place_goes_into_the_script_as_json() {
        let place = serde_json::json!({"path": "/s/a/live?q='\"", "state": null, "session": {"k": "</script>"}});
        let js = restore_script(&place.to_string());
        assert!(js.contains(&format!("const p = {place};")), "{js}");
        assert!(js.contains("if (window !== top"), "{js}");
    }
}
