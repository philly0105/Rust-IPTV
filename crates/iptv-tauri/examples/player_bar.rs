//! Runs the native player bar over a real mpv, without the app:
//!
//! ```text
//! cargo run -p iptv-tauri --example player_bar -- --mpv <mpv.exe> --clip <file>
//!     [--live] [--lang ar|ja] [--size 1280x800] [--at 100,100] [--full] [--bare] [--no-bar]
//! ```
//!
//! Without `--mpv` it is a still picture on black, at `--time` of `--length`
//! seconds, to lay beside the page's own bar. `TSRUST_BAR_DPI=144` draws it for
//! a 150 % screen.
//!
//! `--ahead 1800` puts a live stream's edge that many seconds on.
//! `--hold` keeps the bar up, to measure it. Every action the bar reports is printed and carried out on mpv, which plays
//! without sound. Closing the window ends both.

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
fn main() {
    harness::run();
}

#[cfg(windows)]
mod harness {
    use iptv_tauri_lib::player_bar::{self as bar, *};
    use std::io::{BufRead, BufReader, Write};
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command};
    use std::sync::atomic::{AtomicIsize, Ordering};
    use std::sync::mpsc::{channel, Receiver, Sender};
    use std::sync::Mutex;
    use std::time::{Duration, SystemTime, UNIX_EPOCH};
    use windows::core::w;
    use windows::Win32::Foundation::*;
    use windows::Win32::Graphics::Gdi::*;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_APARTMENTTHREADED};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::HiDpi::*;
    use windows::Win32::UI::Input::KeyboardAndMouse::*;
    use windows::Win32::UI::WindowsAndMessaging::*;

    const STATE: u32 = WM_APP + 1;
    const ACTION: u32 = WM_APP + 2;

    static HOST: AtomicIsize = AtomicIsize::new(0);
    static LATEST: Mutex<Option<BarState>> = Mutex::new(None);
    static ACTIONS: Mutex<Vec<BarAction>> = Mutex::new(Vec::new());
    static TO_MPV: Mutex<Option<Sender<String>>> = Mutex::new(None);
    /// The window before it went full screen.
    static BEFORE: Mutex<Option<RECT>> = Mutex::new(None);

    fn arg(name: &str) -> Option<String> {
        let mut args = std::env::args().skip_while(|a| a != name);
        args.next()?;
        args.next()
    }

    fn flag(name: &str) -> bool {
        std::env::args().any(|a| a == name)
    }

    fn pair(text: &str) -> Option<(i32, i32)> {
        let (a, b) = text.split_once(['x', ','])?;
        Some((a.parse().ok()?, b.parse().ok()?))
    }

    fn info() -> BarInfo {
        use PageAsk::*;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs_f64();
        let mut info = if flag("--live") {
            BarInfo {
                title: "The Evening Report".into(),
                subtitle: Some("The day's stories, and the weather for the week.".into()),
                next: Some("Next at 9:00 PM: Harbour Nights".into()),
                channel: Some("News Channel One".into()),
                number: Some("Channel 12".into()),
                is_live: true,
                can_zap: true,
                pages: vec![
                    Favorite,
                    Record,
                    Captions,
                    Sound,
                    Next,
                    Channels,
                    Guide,
                    Search,
                    Pip,
                    More,
                    LastChannel,
                ],
                on: vec![Favorite],
                programme: Some((now - 1500.0, now + 2100.0)),
                ..Default::default()
            }
        } else {
            BarInfo {
                title: "The Harbour Lights".into(),
                subtitle: Some("2024".into()),
                pages: vec![MyList, Sound, Similar, Guide, Search, Pip, More],
                ..Default::default()
            }
        };
        match arg("--lang").as_deref() {
            Some("ar") => {
                info.title = "أضواء الميناء القديم".into();
                info.subtitle = Some("فيلم درامي من عام 2024".into());
                info.rtl = true;
                info.locale = "ar".into();
                info.labels.back = "رجوع".into();
                info.labels.start_over = "البدء من جديد".into();
                info.labels.live = "مباشر".into();
                info.labels.go_live = "الانتقال إلى البث المباشر".into();
                info.labels.hours_minutes_left = "متبقٍ {h} س و{m} د".into();
                info.labels.minutes_left = "متبقٍ {m} د".into();
                info.labels.pages = vec![
                    (MyList, "قائمتي".into()),
                    (Captions, "الترجمة".into()),
                    (Similar, "المزيد مثل هذا".into()),
                    (Guide, "الدليل".into()),
                    (Search, "بحث".into()),
                    (Record, "تسجيل".into()),
                    (Favorite, "المفضلة".into()),
                    (Channels, "القنوات".into()),
                    (Next, "التالي".into()),
                    (LastChannel, "القناة السابقة".into()),
                ];
            }
            Some("ja") => {
                info.title = "港の灯り 静かな夜の物語".into();
                info.subtitle = Some("2024年 ドラマ".into());
                info.locale = "ja-JP".into();
                info.labels.back = "戻る".into();
                info.labels.start_over = "最初から".into();
                info.labels.minutes_left = "残り{m}分".into();
                info.labels.hours_minutes_left = "残り{h}時間{m}分".into();
            }
            _ => {}
        }
        if let Some(scale) = arg("--ui").and_then(|s| s.parse().ok()) {
            info.ui_scale = scale;
        }
        if let Some(title) = arg("--title") {
            info.title = title;
        }
        info
    }

    pub fn run() {
        unsafe {
            let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            // The app's main thread has COM too.
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let instance: HINSTANCE = GetModuleHandleW(None).unwrap().into();
            for (name, proc) in [
                (w!("BarHarness"), main_proc as WndProc),
                (w!("BarHarnessVideo"), host_proc as WndProc),
            ] {
                RegisterClassW(&WNDCLASSW {
                    lpfnWndProc: Some(proc),
                    hInstance: instance,
                    hCursor: LoadCursorW(None, IDC_ARROW).unwrap(),
                    hbrBackground: HBRUSH(GetStockObject(BLACK_BRUSH).0),
                    lpszClassName: name,
                    style: CS_DBLCLKS,
                    ..Default::default()
                });
            }
            let (x, y) = arg("--at").and_then(|s| pair(&s)).unwrap_or((60, 40));
            let (w, h) = arg("--size").and_then(|s| pair(&s)).unwrap_or((1280, 800));
            let mut r = RECT {
                left: 0,
                top: 0,
                right: w,
                bottom: h,
            };
            let style = if flag("--bare") {
                WS_POPUP
            } else {
                WS_OVERLAPPEDWINDOW
            };
            let _ = AdjustWindowRect(&mut r, style, false);
            let main = CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("BarHarness"),
                w!("Player bar harness"),
                style | WS_CLIPCHILDREN,
                x,
                y,
                r.right - r.left,
                r.bottom - r.top,
                None,
                None,
                Some(instance),
                None,
            )
            .unwrap();
            let host = CreateWindowExW(
                WS_EX_NOPARENTNOTIFY,
                w!("BarHarnessVideo"),
                w!(""),
                WS_CHILD | WS_VISIBLE | WS_CLIPCHILDREN,
                0,
                0,
                w,
                h,
                Some(main),
                None,
                Some(instance),
                None,
            )
            .unwrap();
            HOST.store(host.0 as isize, Ordering::Relaxed);
            let _ = ShowWindow(main, SW_SHOWNORMAL);
            if flag("--full") {
                fullscreen(main);
            }
            let mut mpv = start_mpv(host, main);
            println!(
                "main={} pid={} mpv={}",
                main.0 as isize,
                std::process::id(),
                mpv.as_ref().map_or(0, Child::id)
            );
            if !flag("--no-bar") {
                let raw = main.0 as isize;
                let start = std::time::Instant::now();
                bar::show(
                    raw,
                    info(),
                    BarState {
                        volume: 70.0,
                        time: arg("--time").and_then(|t| t.parse().ok()).unwrap_or(0.0),
                        duration: arg("--length").and_then(|t| t.parse().ok()),
                        fullscreen: flag("--full"),
                        ..Default::default()
                    },
                    Box::new(move |action| {
                        println!("action {action:?}");
                        ACTIONS.lock().unwrap().push(action);
                        let main = HWND(raw as *mut _);
                        let _ = PostMessageW(Some(main), ACTION, WPARAM(0), LPARAM(0));
                    }),
                )
                .unwrap();
                println!("shown in {:?}", start.elapsed());
            }
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            if let Some(mpv) = &mut mpv {
                let _ = mpv.kill();
            }
        }
    }

    type WndProc = unsafe extern "system" fn(HWND, u32, WPARAM, LPARAM) -> LRESULT;

    fn start_mpv(host: HWND, main: HWND) -> Option<Child> {
        let (exe, clip) = (arg("--mpv")?, arg("--clip")?);
        let pipe = format!(r"\\.\pipe\bar-harness-{}", std::process::id());
        const NO_WINDOW: u32 = 0x0800_0000;
        let child = Command::new(exe)
            .args([
                "--no-config",
                "--really-quiet",
                "--ao=null",
                "--volume=70",
                "--keep-open=yes",
                "--loop-file=no",
                "--no-osc",
                "--osd-level=0",
                "--input-default-bindings=no",
                "--input-vo-keyboard=no",
                "--no-input-cursor",
                "--hwdec=auto-safe",
            ])
            .arg(format!("--wid={}", host.0 as isize))
            .arg(format!("--input-ipc-server={pipe}"))
            .arg(clip)
            .creation_flags(NO_WINDOW)
            .spawn()
            .unwrap();
        let (tx, rx) = channel();
        *TO_MPV.lock().unwrap() = Some(tx);
        let main = main.0 as isize;
        std::thread::spawn(move || talk(&pipe, rx, main));
        Some(child)
    }

    /// Asks mpv for its state four times a second and passes commands on.
    fn talk(pipe: &str, commands: Receiver<String>, main: isize) {
        let file = loop {
            match std::fs::OpenOptions::new()
                .read(true)
                .write(true)
                .open(pipe)
            {
                Ok(file) => break file,
                Err(_) => std::thread::sleep(Duration::from_millis(100)),
            }
        };
        let mut out = file.try_clone().unwrap();
        let mut lines = BufReader::new(file).lines();
        let mut ask = |command: &str| -> serde_json::Value {
            writeln!(out, "{{\"command\":[{command}]}}").unwrap();
            loop {
                let Some(Ok(line)) = lines.next() else {
                    return serde_json::Value::Null;
                };
                let v: serde_json::Value = serde_json::from_str(&line).unwrap_or_default();
                if v.get("error").is_some() {
                    return v["data"].clone();
                }
            }
        };
        loop {
            while let Ok(command) = commands.try_recv() {
                ask(&command);
            }
            let mut get = |name: &str| ask(&format!("\"get_property\",\"{name}\""));
            let time = get("time-pos").as_f64().unwrap_or(0.0);
            let duration = get("duration").as_f64();
            let live = flag("--live");
            let state = BarState {
                paused: get("pause").as_bool().unwrap_or(false),
                buffering: flag("--buffering"),
                time,
                duration: duration.filter(|_| !live),
                // A clip stands in for a live stream: its edge is where it
                // would be had nobody paused or gone back.
                seekable: live.then(|| (0.0, edge(time))),
                volume: get("volume").as_f64().unwrap_or(100.0),
                muted: get("mute").as_bool().unwrap_or(false),
                fullscreen: BEFORE.lock().unwrap().is_some(),
            };
            *LATEST.lock().unwrap() = Some(state);
            unsafe {
                let main = Some(HWND(main as *mut _));
                let _ = PostMessageW(main, STATE, WPARAM(0), LPARAM(0));
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }

    fn edge(time: f64) -> f64 {
        static START: Mutex<Option<(std::time::Instant, f64)>> = Mutex::new(None);
        let mut start = START.lock().unwrap();
        let (at, from) = *start.get_or_insert_with(|| {
            let ahead: f64 = arg("--ahead").and_then(|a| a.parse().ok()).unwrap_or(0.0);
            (std::time::Instant::now(), time + ahead)
        });
        (from + at.elapsed().as_secs_f64()).max(time)
    }

    fn mpv(command: String) {
        if let Some(tx) = &*TO_MPV.lock().unwrap() {
            let _ = tx.send(command);
        }
    }

    unsafe fn act(main: HWND, action: BarAction) {
        use BarAction::*;
        match action {
            TogglePause => mpv("\"cycle\",\"pause\"".into()),
            SeekTo(t) => mpv(format!("\"seek\",{t},\"absolute\"")),
            SeekBy(t) => mpv(format!("\"seek\",{t}")),
            SetVolume(v) => {
                mpv(format!("\"set_property\",\"volume\",{v}"));
                mpv("\"set_property\",\"mute\",false".into());
            }
            ToggleMute => mpv("\"cycle\",\"mute\"".into()),
            GoLive => {
                let end = LATEST.lock().unwrap().as_ref().and_then(|s| s.seekable);
                if let Some((_, end)) = end {
                    mpv(format!("\"seek\",{},\"absolute\"", end - 1.0));
                }
            }
            ToggleFullscreen => unsafe { fullscreen(main) },
            _ => {}
        }
    }

    unsafe fn fullscreen(main: HWND) {
        unsafe {
            let mut before = BEFORE.lock().unwrap();
            let (style, r) = match before.take() {
                Some(r) => (WS_OVERLAPPEDWINDOW, r),
                None => {
                    let mut r = RECT::default();
                    let _ = GetWindowRect(main, &mut r);
                    *before = Some(r);
                    let mut m = MONITORINFO {
                        cbSize: size_of::<MONITORINFO>() as u32,
                        ..Default::default()
                    };
                    let on = MonitorFromWindow(main, MONITOR_DEFAULTTONEAREST);
                    let _ = GetMonitorInfoW(on, &mut m);
                    (WS_POPUP, m.rcMonitor)
                }
            };
            drop(before);
            let style = style | WS_VISIBLE | WS_CLIPCHILDREN;
            SetWindowLongPtrW(main, GWL_STYLE, style.0 as isize);
            let (w, h) = (r.right - r.left, r.bottom - r.top);
            let _ = SetWindowPos(
                main,
                None,
                r.left,
                r.top,
                w,
                h,
                SWP_FRAMECHANGED | SWP_NOZORDER,
            );
        }
    }

    unsafe extern "system" fn main_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        unsafe {
            match msg {
                STATE => {
                    let state = LATEST.lock().unwrap().take();
                    if let Some(state) = state {
                        *LATEST.lock().unwrap() = Some(state.clone());
                        bar::update(state);
                        if flag("--hold") {
                            bar::poke();
                        }
                    }
                }
                ACTION => {
                    let actions = std::mem::take(&mut *ACTIONS.lock().unwrap());
                    for action in actions {
                        act(hwnd, action);
                    }
                }
                WM_KEYDOWN | WM_SYSKEYDOWN => {
                    let held = |k: VIRTUAL_KEY| GetKeyState(i32::from(k.0)) < 0;
                    let (ctrl, shift, alt) = (held(VK_CONTROL), held(VK_SHIFT), held(VK_MENU));
                    let result = bar::action_for_key(w.0 as u32, ctrl, shift, alt);
                    let again = l.0 & (1 << 30) != 0;
                    println!("key {:#x} -> {result:?}", w.0);
                    if let (KeyResult::Action(action), true) = (result, !again || result.repeats())
                    {
                        act(hwnd, action);
                        bar::poke();
                        return LRESULT(0);
                    }
                }
                WM_ACTIVATE => println!("main active={}", w.0 & 0xffff),
                WM_SIZE => {
                    let host = HWND(HOST.load(Ordering::Relaxed) as *mut _);
                    let (w, h) = ((l.0 & 0xffff) as i32, (l.0 >> 16 & 0xffff) as i32);
                    let _ = MoveWindow(host, 0, 0, w, h, true);
                }
                WM_DESTROY => {
                    println!("bar still there: {}", bar::is_shown());
                    PostQuitMessage(0);
                }
                _ => {}
            }
            DefWindowProcW(hwnd, msg, w, l)
        }
    }

    unsafe extern "system" fn host_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
        match msg {
            WM_LBUTTONDOWN => println!("video click"),
            WM_LBUTTONDBLCLK => println!("video double click"),
            WM_SIZE => unsafe {
                if let Ok(video) = GetWindow(hwnd, GW_CHILD) {
                    let (w, h) = ((l.0 & 0xffff) as i32, (l.0 >> 16 & 0xffff) as i32);
                    let flags = SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS;
                    let _ = SetWindowPos(video, None, 0, 0, w.max(1), h.max(1), flags);
                }
            },
            _ => {}
        }
        unsafe { DefWindowProcW(hwnd, msg, w, l) }
    }
}
