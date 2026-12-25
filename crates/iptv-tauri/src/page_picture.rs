//! A picture of the closed page, over the window until the new page has
//! painted the same place (`page_sleep`).
//!
//! It is taken just before the page closes and waits as a PNG in a temporary
//! file that goes with its handle, so a minimized app holds no pixels. The
//! window it is drawn in is a child of the main window that exists from then
//! on, and gets its image just before a restore begins. It lies over the new
//! page, whose own background never shows, and under the video.
//!
//! A press on it does nothing but show the pointer as busy: what lies there
//! now may not be what the picture shows.
#![cfg(windows)]

use iptv_core::model::Theme;
use iptv_core::player::Bounds;
use iptv_core::AppState;
use parking_lot::Mutex;
use std::cell::{Cell, RefCell};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::fs::OpenOptionsExt;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Once};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, PhysicalSize};
use webview2_com::CapturePreviewCompletedHandler;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    ICoreWebView2, ICoreWebView2Controller, ICoreWebView2Controller3,
    COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
};
use windows::core::{w, Interface, PCWSTR};
use windows::Win32::Foundation::{
    COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleBitmap, CreateCompatibleDC, CreateSolidBrush, DeleteDC, DeleteObject, FillRect,
    GetDC, ReleaseDC, SelectObject, SetStretchBltMode, StretchDIBits, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HALFTONE, HDC, HGDIOBJ, SRCCOPY,
};
use windows::Win32::Graphics::Imaging::{
    CLSID_WICImagingFactory, GUID_WICPixelFormat32bppBGR, IWICImagingFactory,
    WICBitmapDitherTypeNone, WICBitmapPaletteTypeCustom, WICDecodeMetadataCacheOnDemand,
};
use windows::Win32::Storage::FileSystem::FILE_FLAG_DELETE_ON_CLOSE;
use windows::Win32::System::Com::{
    CoCreateInstance, IStream, CLSCTX_INPROC_SERVER, STREAM_SEEK_END, STREAM_SEEK_SET,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
use windows::Win32::UI::HiDpi::GetDpiForWindow;
use windows::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SHCreateMemStream, SetWindowSubclass,
};
use windows::Win32::UI::WindowsAndMessaging::*;

use crate::pip_state::MAIN_WINDOW;

const CLASS: PCWSTR = w!("TsrustIptvPagePicture");
const SUBCLASS_ID: usize = 0x7069_6374; // "pict"

/// How long the page may take to give its picture; it closes without one then.
const TAKE_LIMIT: Duration = Duration::from_millis(1500);
/// How long the page gets to draw itself again before that. Nobody waits.
const LAYOUT: Duration = Duration::from_millis(400);
/// How long the picture stays over a new page that never says it is ready.
const SHOW_LIMIT: Duration = Duration::from_secs(4);
/// Decoded pixels are kept this long for the next image (a resize).
const PIXELS_MS: u32 = 1500;
const T_PIXELS: usize = 1;
/// Asks the picture to go back over a web view that has just been added.
const WM_RAISE: u32 = WM_APP + 1;

struct Picture {
    /// Deleted by Windows when this closes, also after a crash.
    file: File,
    dpi: u32,
    /// Windows was light then, for a page that follows it.
    light: Option<bool>,
}

struct Pixels {
    bgr: Vec<u8>,
    w: i32,
    h: i32,
}

/// The main window's client area.
#[derive(Clone, Copy, PartialEq)]
struct Seen {
    size: PhysicalSize<u32>,
    dpi: u32,
}

/// When it last showed.
static SEEN: Mutex<Option<Seen>> = Mutex::new(None);
static PICTURE: Mutex<Option<Picture>> = Mutex::new(None);
/// Where the new page wants the video, for when the picture goes.
static VIDEO: Mutex<Option<(isize, Bounds)>> = Mutex::new(None);
/// Bumped whenever a picture is taken or goes: an older time limit is void.
static ROUND: AtomicU64 = AtomicU64::new(0);

thread_local! {
    /// The picture's window, on the main thread.
    static VIEW: RefCell<Option<HWND>> = const { RefCell::new(None) };
    /// What its image was last made for.
    static SHOWN: Cell<Option<Seen>> = const { Cell::new(None) };
    static PIXELS: RefCell<Option<Pixels>> = const { RefCell::new(None) };
}

/// Takes the picture of the open page. Without one the window shows its
/// background colour until the new page paints.
pub async fn take(app: &AppHandle) {
    let started = Instant::now();
    ROUND.fetch_add(1, Ordering::SeqCst);
    *PICTURE.lock() = None;
    let Some(page) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    let Some(seen) = *SEEN.lock() else {
        return;
    };
    // A hidden page draws nothing, so nothing could be pictured. And a
    // minimized window lies far off every screen, at the scale of whichever
    // is nearest: the page is laid out as it was seen, and settles.
    crate::memory::set_webview_visible(&page, true);
    let _ = page.with_webview(move |wv| {
        if let Err(err) = lay_out(&wv.controller(), seen) {
            tracing::debug!(%err, "page not laid out for its picture");
        }
    });
    tokio::time::sleep(LAYOUT).await;
    let (tx, rx) = tokio::sync::oneshot::channel();
    let asked = page.with_webview(move |wv| {
        // SAFETY: called on the webview's thread by `with_webview`; the
        // controller is alive for the call.
        let result = unsafe { wv.controller().CoreWebView2() }.and_then(|core| capture(&core, tx));
        if let Err(err) = result {
            tracing::debug!(%err, "no picture of the page");
        }
    });
    if asked.is_err() {
        return;
    }
    let Ok(Ok(png)) = tokio::time::timeout(TAKE_LIMIT, rx).await else {
        tracing::debug!("the page gave no picture");
        return;
    };
    let bytes = png.len();
    match keep(&png) {
        Ok(file) => {
            *PICTURE.lock() = Some(Picture {
                file,
                dpi: seen.dpi,
                light: follows_windows(app).then(system_is_light),
            });
            tracing::debug!(bytes, ms = started.elapsed().as_millis(), "page pictured");
        }
        Err(err) => tracing::debug!(%err, "could not keep the page's picture"),
    }
}

/// The main window shows: how, for a picture taken when it no longer does.
pub fn seen(app: &AppHandle, size: PhysicalSize<u32>) {
    let Some(Ok(hwnd)) = app.get_window(MAIN_WINDOW).map(|w| w.hwnd()) else {
        return;
    };
    // SAFETY: accepts any window handle.
    let dpi = unsafe { GetDpiForWindow(HWND(hwnd.0)) };
    if dpi > 0 {
        *SEEN.lock() = Some(Seen { size, dpi });
    }
}

fn lay_out(page: &ICoreWebView2Controller, seen: Seen) -> windows::core::Result<()> {
    // SAFETY: plain COM calls on the webview's thread.
    unsafe {
        let scaled = page.cast::<ICoreWebView2Controller3>()?;
        scaled.SetShouldDetectMonitorScaleChanges(false)?;
        scaled.SetRasterizationScale(f64::from(seen.dpi) / 96.0)?;
        page.SetBounds(RECT {
            left: 0,
            top: 0,
            right: seen.size.width as i32,
            bottom: seen.size.height as i32,
        })
    }
}

/// The page stays after all: it follows the window's screen again.
pub fn page_stays(app: &AppHandle) {
    remove(app);
    let Some(page) = app.get_webview(MAIN_WINDOW) else {
        return;
    };
    let _ = page.with_webview(|wv| {
        // SAFETY: as in `lay_out`.
        let _ = unsafe {
            wv.controller()
                .cast::<ICoreWebView2Controller3>()
                .and_then(|c| c.SetShouldDetectMonitorScaleChanges(true))
        };
    });
}

fn capture(
    core: &ICoreWebView2,
    tx: tokio::sync::oneshot::Sender<Vec<u8>>,
) -> windows::core::Result<()> {
    // SAFETY: plain COM calls on the webview's thread; the stream is counted
    // and stays alive in the handler.
    unsafe {
        let stream = SHCreateMemStream(None).ok_or_else(windows::core::Error::empty)?;
        let out = stream.clone();
        let done = CapturePreviewCompletedHandler::create(Box::new(move |result| {
            result?;
            let _ = tx.send(read_all(&out)?);
            Ok(())
        }));
        core.CapturePreview(
            COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
            &stream,
            &done,
        )
    }
}

fn read_all(stream: &IStream) -> windows::core::Result<Vec<u8>> {
    let mut len = 0u64;
    // SAFETY: the buffer is as long as the stream says and outlives the read.
    unsafe {
        stream.Seek(0, STREAM_SEEK_END, Some(&mut len))?;
        stream.Seek(0, STREAM_SEEK_SET, None)?;
        let mut bytes = vec![0u8; len as usize];
        let mut read = 0u32;
        stream
            .Read(
                bytes.as_mut_ptr().cast(),
                bytes.len() as u32,
                Some(&mut read),
            )
            .ok()?;
        bytes.truncate(read as usize);
        Ok(bytes)
    }
}

fn keep(png: &[u8]) -> std::io::Result<File> {
    let name = format!(
        "tsrust-page-{}-{}.png",
        std::process::id(),
        ROUND.load(Ordering::SeqCst)
    );
    let mut file = std::fs::OpenOptions::new()
        .read(true)
        .write(true)
        .create_new(true)
        // No other process may open what the user was looking at.
        .share_mode(0)
        .custom_flags(FILE_FLAG_DELETE_ON_CLOSE.0)
        .open(std::env::temp_dir().join(name))?;
    file.write_all(png)?;
    Ok(file)
}

/// The page has no light or dark setting of its own.
fn follows_windows(app: &AppHandle) -> bool {
    app.try_state::<Arc<AppState>>()
        .is_some_and(|s| s.settings_snapshot().theme == Theme::System)
}

fn system_is_light() -> bool {
    let (mut value, mut size) = (0u32, 4u32);
    // SAFETY: the buffer and its size are valid for the call.
    let found = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            w!("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"),
            w!("AppsUseLightTheme"),
            RRF_RT_REG_DWORD,
            None,
            Some((&raw mut value).cast()),
            Some(&mut size),
        )
    };
    found.is_ok() && value == 1
}

/// Hangs the picture over the page that is about to close.
pub fn hang(app: &AppHandle) {
    if PICTURE.lock().is_none() {
        return;
    }
    let Some(parent) = app.get_window(MAIN_WINDOW).and_then(|w| w.hwnd().ok()) else {
        return;
    };
    let parent = parent.0 as isize;
    let _ = app.run_on_main_thread(move || {
        remove_view();
        let parent = HWND(parent as *mut core::ffi::c_void);
        match create(parent) {
            Ok(view) => VIEW.with_borrow_mut(|v| *v = Some(view)),
            Err(err) => tracing::debug!(%err, "no window for the page's picture"),
        }
    });
}

/// The new page is opening: it has [`SHOW_LIMIT`] to report that it is ready.
pub fn opening(app: &AppHandle) {
    let round = ROUND.load(Ordering::SeqCst);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SHOW_LIMIT).await;
        if ROUND.load(Ordering::SeqCst) == round && PICTURE.lock().is_some() {
            tracing::debug!("the page did not say it was ready");
            remove(&app);
        }
    });
}

/// Takes the picture away.
pub fn remove(app: &AppHandle) {
    ROUND.fetch_add(1, Ordering::SeqCst);
    let _ = app.run_on_main_thread(|| {
        remove_view();
        *PICTURE.lock() = None;
    });
}

/// `invoke('page_painted')`: the page looks as it did when it closed.
#[tauri::command]
pub fn page_painted(app: AppHandle) {
    remove(&app);
}

/// The video stays where the picture has it while that is up: the new page
/// measures its player while it still slides into place. True when `bounds`
/// wait for the end of it (main thread).
pub fn hold_video(video: isize, bounds: Bounds) -> bool {
    let up = VIEW.with_borrow(Option::is_some);
    if up {
        *VIDEO.lock() = Some((video, bounds));
    }
    up
}

fn remove_view() {
    PIXELS.with_borrow_mut(|p| *p = None);
    SHOWN.set(None);
    let Some(view) = VIEW.with_borrow_mut(Option::take) else {
        return;
    };
    // SAFETY: both windows belong to this thread; a window that is gone makes
    // the calls fail.
    unsafe {
        if let Ok(parent) = GetParent(view) {
            let _ = RemoveWindowSubclass(parent, Some(parent_proc), SUBCLASS_ID);
            if let Some((video, bounds)) = VIDEO.lock().take() {
                let scale = f64::from(GetDpiForWindow(parent)) / 96.0;
                let _ = crate::mpv_window::place(parent, scale, video, bounds);
            }
        }
        let _ = DestroyWindow(view);
    }
}

fn create(parent: HWND) -> windows::core::Result<HWND> {
    static CLASS_ONCE: Once = Once::new();
    // SAFETY: called on the thread that owns `parent`; the class, its
    // procedure and the strings live for the whole process.
    unsafe {
        let instance: HINSTANCE = GetModuleHandleW(None)?.into();
        CLASS_ONCE.call_once(|| {
            let class = WNDCLASSEXW {
                cbSize: size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(view_proc),
                hInstance: instance,
                hCursor: LoadCursorW(None, IDC_APPSTARTING).unwrap_or_default(),
                lpszClassName: CLASS,
                ..Default::default()
            };
            RegisterClassExW(&class);
        });
        let mut r = RECT::default();
        GetClientRect(parent, &mut r)?;
        let view = CreateWindowExW(
            // Layered: a surface of its own. Drawn into the main window's,
            // it would lie under everything a web view shows.
            WS_EX_NOPARENTNOTIFY | WS_EX_LAYERED,
            CLASS,
            None,
            WS_CHILD | WS_VISIBLE | WS_CLIPSIBLINGS,
            0,
            0,
            r.right,
            r.bottom,
            Some(parent),
            None,
            Some(instance),
            None,
        )?;
        let _ = SetWindowSubclass(parent, Some(parent_proc), SUBCLASS_ID, view.0 as usize);
        raise(view);
        if !IsIconic(parent).as_bool() {
            show(
                view,
                Seen {
                    size: PhysicalSize::new(r.right as u32, r.bottom as u32),
                    dpi: GetDpiForWindow(parent),
                },
            );
        }
        Ok(view)
    }
}

/// Over the page, under a video that plays in it.
fn raise(view: HWND) {
    const KEEP: SET_WINDOW_POS_FLAGS =
        SET_WINDOW_POS_FLAGS(SWP_NOMOVE.0 | SWP_NOSIZE.0 | SWP_NOACTIVATE.0);
    // SAFETY: z-order changes of windows on this thread.
    unsafe {
        let _ = SetWindowPos(view, Some(HWND_TOP), 0, 0, 0, 0, KEEP);
        let video = GetParent(view)
            .and_then(|p| FindWindowExW(Some(p), None, crate::mpv_window::CLASS_NAME, None));
        if let Ok(video) = video {
            let _ = SetWindowPos(video, Some(HWND_TOP), 0, 0, 0, 0, KEEP);
        }
    }
}

/// Follows the main window. Sees its messages before tao does, so the
/// picture is there before anything else happens in a restore.
unsafe extern "system" fn parent_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    view: usize,
) -> LRESULT {
    let view = HWND(view as *mut core::ffi::c_void);
    // SAFETY: calls on windows of this thread, then plain forwarding.
    unsafe {
        match msg {
            // About to be restored; nothing of it shows yet.
            WM_QUERYOPEN => {
                if let Some(seen) = *SEEN.lock() {
                    show(view, seen);
                }
            }
            WM_SIZE if wparam.0 as u32 != SIZE_MINIMIZED => {
                let now = Seen {
                    size: PhysicalSize::new(
                        lparam.0 as u32 & 0xffff,
                        (lparam.0 >> 16) as u32 & 0xffff,
                    ),
                    dpi: GetDpiForWindow(hwnd),
                };
                if SHOWN.get() != Some(now) {
                    show(view, now);
                }
            }
            // A child was added; it goes on top right after this.
            WM_PARENTNOTIFY if wparam.0 as u32 & 0xffff == WM_CREATE => {
                let _ = PostMessageW(Some(view), WM_RAISE, WPARAM(0), LPARAM(0));
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(parent_proc), SUBCLASS_ID);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}

unsafe extern "system" fn view_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_RAISE => {
            raise(hwnd);
            LRESULT(0)
        }
        WM_TIMER if wparam.0 == T_PIXELS => {
            // SAFETY: this window's own timer.
            let _ = unsafe { KillTimer(Some(hwnd), T_PIXELS) };
            PIXELS.with_borrow_mut(|p| *p = None);
            LRESULT(0)
        }
        // SAFETY: plain forwarding.
        _ => unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) },
    }
}

/// Has the pixels in memory.
fn load(view: HWND) {
    let started = Instant::now();
    PIXELS.with_borrow_mut(|cache| {
        if cache.is_none() {
            *cache = decode()
                .inspect_err(|err| tracing::debug!(%err, "the page's picture could not be read"))
                .ok();
            tracing::debug!(ms = started.elapsed().as_millis(), "page picture read");
        }
    });
    // SAFETY: a timer of this thread's own window.
    unsafe { SetTimer(Some(view), T_PIXELS, PIXELS_MS, None) };
}

/// Gives the window its image for a client area like `at`. Unlike a paint this also works
/// while the main window is minimized, so the image is there before it opens.
fn show(view: HWND, at: Seen) {
    let (w, h) = (at.size.width as i32, at.size.height as i32);
    if w <= 0 || h <= 0 {
        return;
    }
    SHOWN.set(Some(at));
    load(view);
    PIXELS.with_borrow(|cache| {
        // SAFETY: plain GDI calls on this thread; the pixel buffer matches its
        // header, and all that is made here is released here.
        unsafe {
            let Some(p) = cache else {
                let _ = ShowWindow(view, SW_HIDE);
                return;
            };
            let screen = GetDC(None);
            let dc = CreateCompatibleDC(Some(screen));
            let image = CreateCompatibleBitmap(screen, w, h);
            let before = SelectObject(dc, HGDIOBJ(image.0));
            draw(dc, p, at);
            let shown = UpdateLayeredWindow(
                view,
                None,
                None,
                Some(&SIZE { cx: w, cy: h }),
                Some(dc),
                Some(&POINT::default()),
                COLORREF(0),
                None,
                ULW_OPAQUE,
            );
            if let Err(err) = shown {
                tracing::debug!(%err, "the page's picture is not shown");
            }
            SelectObject(dc, before);
            let _ = DeleteObject(HGDIOBJ(image.0));
            let _ = DeleteDC(dc);
            ReleaseDC(None, screen);
        }
    });
}

/// # Safety
/// `dc` holds a bitmap of `at.size`.
unsafe fn draw(dc: HDC, p: &Pixels, at: Seen) {
    let (w, h) = (at.size.width as i32, at.size.height as i32);
    // The page is laid out from its top left; another scale (it comes back on
    // another screen) resizes it.
    let scale = PICTURE.lock().as_ref().map_or(1.0, |then| {
        f64::from(at.dpi.max(1)) / f64::from(then.dpi.max(1))
    });
    let (pw, ph) = (
        (f64::from(p.w) * scale).round() as i32,
        (f64::from(p.h) * scale).round() as i32,
    );
    // SAFETY: the caller's `dc`; the pixel buffer matches the header.
    unsafe {
        if pw < w || ph < h {
            let i = p.bgr.len() - 4;
            let edge = u32::from_le_bytes([p.bgr[i + 2], p.bgr[i + 1], p.bgr[i], 0]);
            let brush = CreateSolidBrush(COLORREF(edge));
            let all = RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            };
            FillRect(dc, &all, brush);
            let _ = DeleteObject(HGDIOBJ(brush.0));
        }
        let info = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: p.w,
                // Negative: the first row is the top one.
                biHeight: -p.h,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        SetStretchBltMode(dc, HALFTONE);
        StretchDIBits(
            dc,
            0,
            0,
            pw,
            ph,
            0,
            0,
            p.w,
            p.h,
            Some(p.bgr.as_ptr().cast()),
            &info,
            DIB_RGB_COLORS,
            SRCCOPY,
        );
    }
}

fn decode() -> windows::core::Result<Pixels> {
    let mut png = Vec::new();
    {
        let mut kept = PICTURE.lock();
        let picture = kept
            .as_mut()
            // Windows went from light to dark, or back, and the page with it.
            .filter(|p| p.light.is_none_or(|was| was == system_is_light()))
            .ok_or_else(windows::core::Error::empty)?;
        picture.file.seek(SeekFrom::Start(0))?;
        picture.file.read_to_end(&mut png)?;
    }
    // SAFETY: plain COM calls; the buffer has the size they are told.
    unsafe {
        let factory: IWICImagingFactory =
            CoCreateInstance(&CLSID_WICImagingFactory, None, CLSCTX_INPROC_SERVER)?;
        let stream = SHCreateMemStream(Some(&png)).ok_or_else(windows::core::Error::empty)?;
        let frame = factory
            .CreateDecoderFromStream(&stream, std::ptr::null(), WICDecodeMetadataCacheOnDemand)?
            .GetFrame(0)?;
        let bgr = factory.CreateFormatConverter()?;
        bgr.Initialize(
            &frame,
            &GUID_WICPixelFormat32bppBGR,
            WICBitmapDitherTypeNone,
            None,
            0.0,
            WICBitmapPaletteTypeCustom,
        )?;
        let (mut w, mut h) = (0u32, 0u32);
        bgr.GetSize(&mut w, &mut h)?;
        let mut pixels = vec![0u8; w as usize * h as usize * 4];
        bgr.CopyPixels(std::ptr::null(), w * 4, &mut pixels)?;
        Ok(Pixels {
            bgr: pixels,
            w: w as i32,
            h: h as i32,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::keep;

    #[test]
    fn the_file_is_nobody_elses_and_goes_with_its_handle() {
        let ours = format!("tsrust-page-{}-", std::process::id());
        let find = || {
            std::fs::read_dir(std::env::temp_dir())
                .unwrap()
                .filter_map(Result::ok)
                .find(|e| e.file_name().to_string_lossy().starts_with(&ours))
        };
        let file = keep(b"png").unwrap();
        let path = find().expect("kept in the temporary folder").path();
        assert!(std::fs::File::open(&path).is_err());
        drop(file);
        assert!(find().is_none());
    }
}
