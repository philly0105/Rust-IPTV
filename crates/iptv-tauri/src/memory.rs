//! Idle memory trimming (Windows).
//!
//! Most of the desktop footprint is WebView2 (browser, GPU, renderer, and
//! utility processes), not the app. The levers the app controls:
//!
//! - `ICoreWebView2_19::MemoryUsageTargetLevel`: `Low` while the window is
//!   minimized or nobody uses the page ([`page_idle`]) asks WebView2 to drop
//!   caches and trim its processes; `Normal` again on focus and on the first
//!   input. Not on blur: an unfocused window may still be playing.
//! - `SetProcessWorkingSetSize(-1, -1)` on the app process after startup, on
//!   minimize and while the page is idle, which releases pages touched only
//!   during boot or for the last page.
//! - `ICoreWebView2Controller::IsVisible`: false while the window is
//!   minimized, so the page stops rendering.
//!
//! Static Chromium flags that keep the process tree small live in
//! `tauri.conf.json` (`additionalBrowserArgs`). Two of them, measured on a
//! 564k-item library:
//!
//! - `--js-flags=--memory-saver-mode`: V8 collects sooner instead of letting
//!   the heap grow. 90 to 120 MB less in the renderer on every page. With
//!   `--min-semi-space-size=8` (MB) a page being drawn is collected less
//!   often, which halves the 10 to 20 ms this mode adds to opening one.
//! - `--force-gpu-mem-discardable-limit-mb=16`: artwork uploaded to the GPU
//!   and no longer on screen is dropped past 16 MB. Without it the GPU
//!   process grew with every page visited (72, 80, 89 MB after each of three
//!   tours; 75, 73, 72 with it). What is on screen is never dropped.

use tauri::{Runtime, WebviewWindow};

/// Trims the app process's working set (pages stay in the standby list and
/// fault back in cheaply if needed).
pub fn trim_working_set() {
    use windows::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
    // SAFETY: GetCurrentProcess returns a pseudo handle that needs no closing;
    // (usize::MAX, usize::MAX) is the documented "trim" request.
    unsafe {
        let _ = SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX);
    }
}

/// Hands the free blocks at the end of the process heap, where Rust and
/// SQLite allocate, back to the system: 10 to 25 MB after a few pages.
fn compact_heap() {
    windows::core::link!("kernel32.dll" "system" fn GetProcessHeap() -> isize);
    windows::core::link!("kernel32.dll" "system" fn HeapCompact(heap: isize, flags: u32) -> usize);
    // SAFETY: the process heap lives as long as the process; without flags
    // the call takes the heap's own lock.
    unsafe {
        HeapCompact(GetProcessHeap(), 0);
    }
}

/// `invoke('page_idle', { idle })` (src/shell/idleMemory.ts): nobody has used
/// the page for a while and nothing plays in it (said again while that
/// lasts), or someone uses it again. Off the main thread: compacting the
/// heap takes some milliseconds.
#[tauri::command(async)]
pub fn page_idle(window: WebviewWindow, idle: bool) {
    // WebView2 trims its processes when the level changes to Low, so a page
    // that stays idle leaves Low for a moment.
    set_webview_memory_low(&window, false);
    if idle {
        set_webview_memory_low(&window, true);
        compact_heap();
        trim_working_set();
    }
}

/// What the main webview was last told (it starts visible).
static WEBVIEW_VISIBLE: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);

/// A page that has just been opened is visible.
pub fn webview_opened() {
    WEBVIEW_VISIBLE.store(true, std::sync::atomic::Ordering::SeqCst);
}

/// Tells WebView2 whether the main window can be seen
/// (`ICoreWebView2Controller::IsVisible`). Hidden, the page reports
/// `visibilityState = hidden` and Chromium throttles its timers, animation
/// frames and rendering. Chromium cannot find out by itself: native occlusion
/// tracking is off (`tauri.conf.json`). Embedded mpv is a separate child
/// window of the main window and keeps playing. Only changes are sent.
pub fn set_webview_visible<R: Runtime>(window: &WebviewWindow<R>, visible: bool) {
    use std::sync::atomic::Ordering;
    if WEBVIEW_VISIBLE.swap(visible, Ordering::SeqCst) == visible {
        return;
    }
    tracing::debug!(visible, "webview visibility");
    let result = window.with_webview(move |wv| {
        // SAFETY: called on the webview's thread by `with_webview`; the
        // controller is alive for the call.
        if let Err(err) = unsafe { wv.controller().SetIsVisible(visible) } {
            tracing::debug!(%err, "WebView2 visibility not applied");
        }
    });
    if let Err(err) = result {
        tracing::debug!(%err, "with_webview failed");
    }
}

/// What a main-window event means for the webview: hidden once the window is
/// minimized, shown again on any other size change (restore from the taskbar,
/// Alt+Tab, tray) or on focus; `None` for other events. `minimized` is only
/// asked on a size change.
pub fn visibility_after(
    event: &tauri::WindowEvent,
    minimized: impl FnOnce() -> bool,
) -> Option<bool> {
    match event {
        tauri::WindowEvent::Focused(true) => Some(true),
        tauri::WindowEvent::Resized(_) => Some(!minimized()),
        _ => None,
    }
}

/// What a window event means for WebView2's memory target: Low (and a
/// working-set trim) once the window is minimized, Normal again on focus;
/// `None` for other events. Losing focus alone changes nothing: an unfocused
/// window is often still showing video (picture-in-picture, a second
/// monitor), and Low there makes playback and the UI fault back in.
/// `minimized` is only asked on a size change.
pub fn memory_low_after(
    event: &tauri::WindowEvent,
    minimized: impl FnOnce() -> bool,
) -> Option<bool> {
    match event {
        tauri::WindowEvent::Focused(true) => Some(false),
        tauri::WindowEvent::Resized(_) => minimized().then_some(true),
        _ => None,
    }
}

/// Sets WebView2's memory usage target level (`low = true` for Low).
pub fn set_webview_memory_low<R: Runtime>(window: &WebviewWindow<R>, low: bool) {
    let result = window.with_webview(move |wv| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows::core::Interface;
        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        // SAFETY: called on the webview's thread by `with_webview`; the
        // controller and its CoreWebView2 are alive for the call.
        let applied = unsafe {
            wv.controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_19>())
                .and_then(|core| core.SetMemoryUsageTargetLevel(level))
        };
        if let Err(err) = applied {
            tracing::debug!(%err, "WebView2 memory target level not applied");
        }
    });
    if let Err(err) = result {
        tracing::debug!(%err, "with_webview failed");
    }
}

#[cfg(test)]
mod tests {
    use super::{memory_low_after, visibility_after};
    use tauri::{PhysicalSize, WindowEvent};

    #[test]
    fn minimizing_hides_the_page_and_restoring_or_focusing_shows_it() {
        let resized = WindowEvent::Resized(PhysicalSize::new(0, 0));
        assert_eq!(
            visibility_after(&resized, || true),
            Some(false),
            "minimized"
        );
        assert_eq!(visibility_after(&resized, || false), Some(true), "restored");
        assert_eq!(
            visibility_after(&WindowEvent::Focused(true), || unreachable!()),
            Some(true)
        );
        assert_eq!(
            visibility_after(&WindowEvent::Focused(false), || unreachable!()),
            None,
            "blur alone keeps it visible"
        );
    }

    #[test]
    fn only_minimizing_lowers_the_memory_target() {
        let resized = WindowEvent::Resized(PhysicalSize::new(0, 0));
        assert_eq!(memory_low_after(&resized, || true), Some(true), "minimized");
        assert_eq!(memory_low_after(&resized, || false), None, "resized");
        assert_eq!(
            memory_low_after(&WindowEvent::Focused(true), || unreachable!()),
            Some(false)
        );
        assert_eq!(
            memory_low_after(&WindowEvent::Focused(false), || unreachable!()),
            None,
            "blur alone keeps the normal target (picture-in-picture, a second monitor)"
        );
    }
}
