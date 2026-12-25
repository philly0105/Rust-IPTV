//! Names for screen readers and other UI Automation clients: under every
//! control lies a standard Windows button or slider with its name, state and
//! place. They are never seen (a layered window shows its bitmap alone), the
//! mouse goes through them, and they give up the focus at once. Pressing one
//! from outside presses the control.

use super::scene::{Ctl, Rect, Scene};
use windows::core::{w, HSTRING};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::ValidateRect;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Accessibility::{CAccPropServices, IAccPropServices, Name_Property_GUID};
use windows::Win32::UI::Controls::{TBM_SETPOS, TBM_SETRANGEMAX, TBS_NOTICKS, TRACKBAR_CLASSW};
use windows::Win32::UI::Input::KeyboardAndMouse::{EnableWindow, SetFocus};
use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::*;

/// Sent to the strip when a client presses a control: `lparam` is the button.
pub const PRESSED: u32 = WM_APP + 1;

/// Missing from the `windows` crate.
const TBM_GETPOS: u32 = WM_USER;

const SUBCLASS: usize = 1;

struct Named {
    ctl: Ctl,
    hwnd: HWND,
    rect: Rect,
    name: String,
    enabled: bool,
    value: i32,
    range: i32,
}

#[derive(Default)]
pub struct Names {
    all: Vec<Named>,
    /// Names the sliders, which do not go by their window's text.
    sliders: Option<IAccPropServices>,
}

impl Names {
    /// Follows the scene. `strips` are the two windows with the y each starts
    /// at in the scene.
    pub fn sync(&mut self, scene: &Scene, volume: f64, strips: [(HWND, f32); 2]) {
        self.all.retain(|n| {
            let stays = scene.hits.iter().any(|h| h.ctl == n.ctl);
            if !stays {
                // SAFETY: a child window this thread made.
                let _ = unsafe { DestroyWindow(n.hwnd) };
            }
            stays
        });
        for hit in &scene.hits {
            let (strip, top) = if hit.rect.bottom() <= scene.top_h {
                strips[0]
            } else {
                strips[1]
            };
            let rect = Rect {
                y: hit.rect.y - top,
                ..hit.rect
            };
            let (value, range) = match (hit.ctl, &scene.seek) {
                (Ctl::Seek, Some(axis)) => {
                    ((axis.value - axis.min) as i32, (axis.max - axis.min) as i32)
                }
                (Ctl::Volume, _) => (volume.round() as i32, 100),
                _ => (0, 0),
            };
            let at = match self.all.iter().position(|n| n.ctl == hit.ctl) {
                Some(at) => at,
                None => {
                    let Some(hwnd) = create(hit.ctl, strip) else {
                        continue;
                    };
                    self.all.push(Named {
                        ctl: hit.ctl,
                        hwnd,
                        rect: Rect::default(),
                        name: String::new(),
                        enabled: true,
                        value: -1,
                        range: -1,
                    });
                    self.all.len() - 1
                }
            };
            let n = &mut self.all[at];
            // SAFETY: plain calls on a child window of this thread.
            unsafe {
                if n.rect != rect {
                    let flags = SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOREDRAW;
                    let (x, y, w, h) = (rect.x, rect.y, rect.w, rect.h);
                    let _ =
                        SetWindowPos(n.hwnd, None, x as i32, y as i32, w as i32, h as i32, flags);
                    n.rect = rect;
                }
                if n.name != hit.name {
                    let name = HSTRING::from(&hit.name);
                    let _ = SetWindowTextW(n.hwnd, &name);
                    if range > 0 {
                        if self.sliders.is_none() {
                            let context = CLSCTX_INPROC_SERVER;
                            self.sliders = CoCreateInstance(&CAccPropServices, None, context).ok();
                        }
                        if let Some(names) = &self.sliders {
                            let client = OBJID_CLIENT.0 as u32;
                            let property = Name_Property_GUID;
                            let _ =
                                names.SetHwndPropStr(n.hwnd, client, CHILDID_SELF, property, &name);
                        }
                    }
                    n.name.clone_from(&hit.name);
                }
                if n.enabled != hit.enabled {
                    let _ = EnableWindow(n.hwnd, hit.enabled);
                    n.enabled = hit.enabled;
                }
                if n.range != range {
                    let range = LPARAM(range as isize);
                    SendMessageW(n.hwnd, TBM_SETRANGEMAX, Some(WPARAM(0)), Some(range));
                }
                if n.value != value {
                    let value = LPARAM(value as isize);
                    SendMessageW(n.hwnd, TBM_SETPOS, Some(WPARAM(0)), Some(value));
                }
            }
            (n.value, n.range) = (value, range);
        }
    }

    pub fn ctl(&self, hwnd: HWND) -> Option<Ctl> {
        self.all.iter().find(|n| n.hwnd == hwnd).map(|n| n.ctl)
    }
}

/// Where a client moved a slider to.
pub fn slider_value(hwnd: HWND) -> i32 {
    // SAFETY: a query to a child window of this thread.
    unsafe { SendMessageW(hwnd, TBM_GETPOS, None, None).0 as i32 }
}

fn create(ctl: Ctl, strip: HWND) -> Option<HWND> {
    let slider = matches!(ctl, Ctl::Seek | Ctl::Volume);
    let (class, style) = if slider {
        (TRACKBAR_CLASSW, TBS_NOTICKS)
    } else {
        (w!("BUTTON"), 0)
    };
    // SAFETY: creates a child of a window of this thread; system classes.
    unsafe {
        let hwnd = CreateWindowExW(
            WS_EX_NOPARENTNOTIFY,
            class,
            w!(""),
            WS_CHILD | WS_VISIBLE | WINDOW_STYLE(style),
            0,
            0,
            1,
            1,
            Some(strip),
            None,
            None,
            None,
        )
        .ok()?;
        let _ = SetWindowSubclass(hwnd, Some(proc), SUBCLASS, 0);
        Some(hwnd)
    }
}

unsafe extern "system" fn proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _data: usize,
) -> LRESULT {
    // SAFETY: plain calls on a child window of this thread, from its own
    // window procedure.
    unsafe {
        match msg {
            WM_NCHITTEST => return LRESULT(HTTRANSPARENT as isize),
            WM_ERASEBKGND => return LRESULT(1),
            WM_PAINT => {
                let _ = ValidateRect(Some(hwnd), None::<*const RECT>);
                return LRESULT(0);
            }
            // A button would take the focus to be pressed.
            WM_LBUTTONDOWN => return LRESULT(0),
            BM_CLICK | WM_LBUTTONUP => {
                if let Ok(strip) = GetParent(hwnd) {
                    let me = LPARAM(hwnd.0 as isize);
                    let _ = PostMessageW(Some(strip), PRESSED, WPARAM(0), me);
                }
                return LRESULT(0);
            }
            WM_SETFOCUS => {
                if let Ok(main) = GetParent(hwnd).and_then(|s| GetWindow(s, GW_OWNER)) {
                    let _ = SetFocus(Some(main));
                }
                return LRESULT(0);
            }
            WM_NCDESTROY => {
                let _ = RemoveWindowSubclass(hwnd, Some(proc), SUBCLASS);
            }
            _ => {}
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }
}
