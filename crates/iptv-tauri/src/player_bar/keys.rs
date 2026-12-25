//! The keys while the page is away, as `usePlaybackShortcuts.ts`,
//! `NumberEntry.tsx` and the shell's `GlobalShortcuts` have them.

use super::{window, BarAction, BarInfo, BarState, PageAsk};
use super::{SEEK_STEP, SEEK_STEP_LARGE, VOLUME_STEP};
use windows::Win32::UI::Input::KeyboardAndMouse::*;

/// What a key means to the player.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum KeyResult {
    Action(BarAction),
    /// A shortcut of the page: wake it, into that place when there is one, and
    /// give it the key again otherwise.
    WakePage(Option<PageAsk>),
    Ignore,
}

impl KeyResult {
    /// Whether a held key's repeats count. Steps go on; toggles, jumps and
    /// anything that wakes the page are one per press.
    pub fn repeats(&self) -> bool {
        use BarAction::*;
        matches!(
            self,
            Self::Action(SeekBy(_) | SetVolume(_) | ChannelUp | ChannelDown)
        )
    }
}

/// What the key `vk` (a virtual-key code) does now. Meant for a key press that
/// will be acted on: a volume step builds on the one before it, even when mpv
/// has not reported that one yet. [`KeyResult::Ignore`] while the bar is not
/// in use (between [`super::hide`] and [`super::show`]).
pub fn action_for_key(vk: u32, ctrl: bool, shift: bool, alt: bool) -> KeyResult {
    let Some((info, state)) = window::snapshot() else {
        return KeyResult::Ignore;
    };
    let typed = typed_char(vk, ctrl, shift, alt);
    let result = resolve(
        &info,
        &state,
        VIRTUAL_KEY(vk as u16),
        typed,
        ctrl,
        shift,
        alt,
    );
    if let KeyResult::Action(BarAction::SetVolume(v)) = result {
        window::expect_volume(v);
    }
    result
}

fn resolve(
    info: &BarInfo,
    state: &BarState,
    vk: VIRTUAL_KEY,
    typed: Option<char>,
    ctrl: bool,
    shift: bool,
    alt: bool,
) -> KeyResult {
    use BarAction::*;
    use KeyResult::*;
    let has = |ask: PageAsk| info.pages.contains(&ask) && !info.disabled.contains(&ask);
    let page = |ask: PageAsk| {
        if has(ask) {
            WakePage(Some(ask))
        } else {
            Ignore
        }
    };
    let seek = |by: f64| {
        if state.can_seek(info.is_live) {
            Action(SeekBy(by))
        } else {
            Ignore
        }
    };
    let volume = |by: f64| Action(SetVolume((state.volume + by).round().clamp(0.0, 100.0)));
    let zap = |to: BarAction, item: PageAsk| if info.can_zap { Action(to) } else { page(item) };

    match (vk, ctrl, shift, alt) {
        // The keyboard's media keys work with anything held.
        (VK_MEDIA_PLAY_PAUSE, ..) => return Action(TogglePause),
        (VK_MEDIA_STOP, ..) => return WakePage(None),
        (VK_MEDIA_NEXT_TRACK, ..) => return zap(ChannelDown, PageAsk::NextItem),
        (VK_MEDIA_PREV_TRACK, ..) => return zap(ChannelUp, PageAsk::PreviousItem),
        // The shell's: palette, search, recently watched, theme, streaming.
        (VK_K | VK_R, true, false, false) => return WakePage(None),
        (VK_F, true, false, false) => return WakePage(Some(PageAsk::Search)),
        (VK_L, true, true, false) => return WakePage(None),
        // Parental controls lock at once.
        (VK_L, true, false, true) => return WakePage(None),
        (VK_S, false, true, true) => return WakePage(None),
        (_, true, ..) | (.., true) => return Ignore,
        _ => {}
    }
    match (vk, shift) {
        (VK_SPACE | VK_K, false) => Action(TogglePause),
        (VK_F | VK_F11, false) => Action(ToggleFullscreen),
        // One step out: full screen first, then the full window.
        (VK_ESCAPE, false) => Action(if state.fullscreen {
            ToggleFullscreen
        } else {
            Back
        }),
        (VK_LEFT, false) | (VK_J, false) => seek(-SEEK_STEP),
        (VK_RIGHT, false) | (VK_L, false) => seek(SEEK_STEP),
        (VK_LEFT, true) => seek(-SEEK_STEP_LARGE),
        (VK_RIGHT, true) => seek(SEEK_STEP_LARGE),
        (VK_UP, false) => volume(VOLUME_STEP),
        (VK_DOWN, false) => volume(-VOLUME_STEP),
        (VK_M, false) => Action(ToggleMute),
        (VK_PRIOR, false) if info.can_zap => Action(ChannelUp),
        (VK_NEXT, false) if info.can_zap => Action(ChannelDown),
        (VK_N, false) => page(PageAsk::NextItem),
        (VK_P, true) => page(PageAsk::PreviousItem),
        // The channel list where there is one, else subtitles on and off.
        (VK_C, false) if has(PageAsk::Channels) => WakePage(Some(PageAsk::Channels)),
        (VK_C, false) => page(PageAsk::Captions),
        (VK_C, true) => WakePage(Some(PageAsk::Sound)),
        (VK_B, false) => WakePage(Some(PageAsk::LastChannel)),
        // Channel history, on live TV only.
        (VK_B, true) if info.is_live => WakePage(None),
        // Window fill; sync; sleep timer, stream info, screenshot; toasts.
        (VK_F, true) | (VK_G | VK_H, _) | (VK_Z | VK_I | VK_S | VK_F8, false) => WakePage(None),
        // The bar never has the focus, so moving it is the page's.
        (VK_TAB, _) => WakePage(None),
        _ => match typed {
            Some(c @ '0'..='9') if info.can_zap => WakePage(Some(PageAsk::Number(c as u8 - b'0'))),
            Some('/') => WakePage(Some(PageAsk::Search)),
            Some('?') => WakePage(None),
            _ => Ignore,
        },
    }
}

/// The character the key types in the user's layout: digits need Shift on a
/// French keyboard, and `/` and `?` move around.
fn typed_char(vk: u32, ctrl: bool, shift: bool, alt: bool) -> Option<char> {
    let mut held = [0u8; 256];
    for (key, on) in [(VK_CONTROL, ctrl), (VK_SHIFT, shift), (VK_MENU, alt)] {
        held[usize::from(key.0)] = if on { 0x80 } else { 0 };
    }
    let mut text = [0u16; 4];
    /// Leaves a dead key pressed before this one as it was.
    const KEEP_STATE: u32 = 1 << 2;
    // SAFETY: plain queries with buffers that outlive the calls.
    let n = unsafe {
        let layout = GetKeyboardLayout(0);
        let scan = MapVirtualKeyExW(vk, MAPVK_VK_TO_VSC, Some(layout));
        ToUnicodeEx(vk, scan, &held, &mut text, KEEP_STATE, Some(layout))
    };
    (n == 1)
        .then(|| char::from_u32(u32::from(text[0])))
        .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;
    use BarAction::*;
    use KeyResult::*;

    fn film() -> (BarInfo, BarState) {
        let info = BarInfo {
            pages: vec![PageAsk::Sound, PageAsk::More, PageAsk::NextItem],
            ..Default::default()
        };
        let state = BarState {
            duration: Some(600.0),
            volume: 98.0,
            ..Default::default()
        };
        (info, state)
    }

    fn channel() -> (BarInfo, BarState) {
        let info = BarInfo {
            is_live: true,
            can_zap: true,
            pages: vec![PageAsk::Channels],
            ..Default::default()
        };
        (info, BarState::default())
    }

    #[test]
    fn parental_controls_lock_from_the_video_too() {
        let (info, state) = film();
        let locked = resolve(&info, &state, VK_L, None, true, false, true);
        assert_eq!(locked, WakePage(None));
    }

    fn press((info, state): &(BarInfo, BarState), vk: VIRTUAL_KEY, shift: bool) -> KeyResult {
        resolve(info, state, vk, None, false, shift, false)
    }

    #[test]
    fn transport_keys_act_without_the_page() {
        let f = film();
        assert_eq!(press(&f, VK_SPACE, false), Action(TogglePause));
        assert_eq!(press(&f, VK_K, false), Action(TogglePause));
        assert_eq!(press(&f, VK_LEFT, false), Action(SeekBy(-10.0)));
        assert_eq!(press(&f, VK_RIGHT, true), Action(SeekBy(30.0)));
        assert_eq!(press(&f, VK_J, false), Action(SeekBy(-10.0)));
        assert_eq!(press(&f, VK_UP, false), Action(SetVolume(100.0)));
        assert_eq!(press(&f, VK_DOWN, false), Action(SetVolume(93.0)));
        assert_eq!(press(&f, VK_M, false), Action(ToggleMute));
        assert_eq!(press(&f, VK_F, false), Action(ToggleFullscreen));
    }

    #[test]
    fn escape_steps_out_one_level_at_a_time() {
        let mut f = film();
        assert_eq!(press(&f, VK_ESCAPE, false), Action(Back));
        f.1.fullscreen = true;
        assert_eq!(press(&f, VK_ESCAPE, false), Action(ToggleFullscreen));
    }

    #[test]
    fn a_live_stream_without_a_rewind_window_does_not_seek() {
        let mut c = channel();
        assert_eq!(press(&c, VK_LEFT, false), Ignore);
        c.1.seekable = Some((0.0, 20.0));
        assert_eq!(press(&c, VK_LEFT, false), Ignore);
        c.1.seekable = Some((0.0, 40.0));
        assert_eq!(press(&c, VK_LEFT, false), Action(SeekBy(-10.0)));
    }

    #[test]
    fn channel_keys_need_a_channel() {
        let (f, c) = (film(), channel());
        assert_eq!(press(&c, VK_PRIOR, false), Action(ChannelUp));
        assert_eq!(press(&c, VK_MEDIA_NEXT_TRACK, false), Action(ChannelDown));
        assert_eq!(press(&f, VK_PRIOR, false), Ignore);
        assert_eq!(
            press(&f, VK_MEDIA_NEXT_TRACK, false),
            WakePage(Some(PageAsk::NextItem))
        );
        let digit = |(info, state): &(BarInfo, BarState)| {
            resolve(info, state, VK_7, Some('7'), false, false, false)
        };
        assert_eq!(digit(&c), WakePage(Some(PageAsk::Number(7))));
        assert_eq!(digit(&f), Ignore);
    }

    #[test]
    fn page_shortcuts_wake_it_and_other_keys_are_left_alone() {
        let (f, c) = (film(), channel());
        assert_eq!(press(&c, VK_C, false), WakePage(Some(PageAsk::Channels)));
        // This film has no subtitles to turn on.
        assert_eq!(press(&f, VK_C, false), Ignore);
        assert_eq!(press(&f, VK_C, true), WakePage(Some(PageAsk::Sound)));
        for key in [VK_I, VK_S, VK_Z, VK_G, VK_TAB, VK_F8] {
            assert_eq!(press(&f, key, false), WakePage(None), "{key:?}");
        }
        assert_eq!(press(&f, VK_X, false), Ignore);
        let (info, state) = &f;
        let combo = |vk, ctrl, shift, alt| resolve(info, state, vk, None, ctrl, shift, alt);
        assert_eq!(combo(VK_K, true, false, false), WakePage(None));
        assert_eq!(combo(VK_SPACE, true, false, false), Ignore);
        assert_eq!(combo(VK_F4, false, false, true), Ignore);
    }

    #[test]
    fn only_steps_repeat_while_a_key_is_held() {
        assert!(Action(SeekBy(10.0)).repeats());
        assert!(!Action(TogglePause).repeats());
        assert!(!WakePage(None).repeats());
    }
}
