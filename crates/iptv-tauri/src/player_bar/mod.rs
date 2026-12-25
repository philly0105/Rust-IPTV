//! The player's controls drawn natively over embedded mpv, for while the page
//! (and every WebView2 process) is closed.
//!
//! It is the full window's bar of the web player
//! (`src/features/player/components/cinema`): the same keys, pills, sizes and
//! places, in the same typeface, on its soft gradient. What needs the page is
//! drawn as well and answers with [`BarAction::Page`], so the caller can wake
//! the page straight into that panel; the pressed pill stays lit until
//! [`hide`].
//!
//! Two layered popups owned by the main window (`window.rs`) are painted by
//! Direct2D's software renderer (`draw.rs`) from a list of shapes
//! (`scene.rs`). Two equal lists mean nothing to paint, so [`update`] may be
//! called as often as mpv reports. Neither popup ever takes the focus, and
//! outside the controls the mouse goes through them to the video.
//!
//! Every function here must be called on the main window's thread; from any
//! other they do nothing ([`show`] fails).
#![cfg(windows)]

mod a11y;
mod draw;
mod icons;
mod keys;
mod scene;
mod window;

pub use keys::{action_for_key, KeyResult};
pub use window::{clock_text, hide, is_shown, poke, set_info, show, update};

/// Something only the page can do or show.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PageAsk {
    Channels,
    /// What the channel airs next.
    Next,
    Episodes,
    Similar,
    /// Subtitles and audio.
    Sound,
    More,
    Guide,
    Search,
    Pip,
    Record,
    /// The first digit of a channel's number.
    Number(u8),
    /// The Subtitles pill's own half: on or off.
    Captions,
    Favorite,
    MyList,
    /// The programme on air from its first second, where the stream itself
    /// does not reach back that far. A title starts over natively.
    StartOver,
    /// The channel watched before this one.
    LastChannel,
    /// The item before and after this one in the queue (an episode).
    PreviousItem,
    NextItem,
}

/// What the user did on the bar.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum BarAction {
    TogglePause,
    /// Seconds in the stream's own time, as `BarState::time` counts.
    SeekTo(f64),
    SeekBy(f64),
    /// 0..=100. Above 0 it also unmutes, as the page's volume does.
    SetVolume(f64),
    ToggleMute,
    ToggleFullscreen,
    GoLive,
    ChannelUp,
    ChannelDown,
    Page(PageAsk),
    /// Leave the full window for the page underneath.
    Back,
}

/// What plays, and which of the page's controls it has.
#[derive(Clone, Debug, PartialEq)]
pub struct BarInfo {
    /// The large line: a film, a programme, or a channel without a guide.
    pub title: String,
    /// The bold line under it: a film's year, a programme's description.
    pub subtitle: Option<String>,
    pub is_live: bool,
    pub can_zap: bool,
    /// `--color-accent-solid`, 0xRRGGBB: the play key and what has played.
    pub accent: u32,
    pub labels: BarLabels,
    /// The page's controls that were showing, in its order.
    pub pages: Vec<PageAsk>,
    /// Those of them that are on (subtitles, a favorite), drawn pale.
    pub on: Vec<PageAsk>,
    /// Those of them that cannot be pressed now (no episode before this one).
    pub disabled: Vec<PageAsk>,
    /// Over the title: the channel's name, when the title is a programme.
    pub channel: Option<String>,
    /// Beside it: "Channel 12".
    pub number: Option<String>,
    /// The quiet text after the subtitle: "Next at 9:00 PM: News", or that
    /// there is no guide.
    pub next: Option<String>,
    /// The programme on air, start and end in Unix seconds.
    pub programme: Option<(f64, f64)>,
    /// `intlLocale()` of the app's language, for clock times.
    pub locale: String,
    /// The app's language runs from right to left.
    pub rtl: bool,
    /// The interface size from Settings (1.0 is 100 %), without the window's
    /// own share of `--ui-scale`, which the bar works out itself.
    pub ui_scale: f64,
}

impl Default for BarInfo {
    fn default() -> Self {
        Self {
            title: String::new(),
            subtitle: None,
            is_live: false,
            can_zap: false,
            accent: 0xff_ffff,
            labels: BarLabels::default(),
            pages: Vec::new(),
            on: Vec::new(),
            disabled: Vec::new(),
            channel: None,
            number: None,
            next: None,
            programme: None,
            locale: "en".into(),
            rtl: false,
            ui_scale: 1.0,
        }
    }
}

/// Translated strings. The default is the page's English.
#[derive(Clone, Debug, PartialEq)]
pub struct BarLabels {
    pub play: String,
    pub pause: String,
    pub replay: String,
    pub back: String,
    pub mute: String,
    pub unmute: String,
    pub muted: String,
    pub volume: String,
    /// `{percent}` is the level.
    pub volume_percent: String,
    pub fullscreen: String,
    pub exit_fullscreen: String,
    pub seek: String,
    pub skip_back: String,
    pub skip_forward: String,
    pub previous_channel: String,
    pub next_channel: String,
    pub start_over: String,
    pub live: String,
    pub go_live: String,
    /// The end of the line on a channel without a guide.
    pub now: String,
    pub buffering: String,
    /// `{h}` and `{m}`: "1h 28m left".
    pub hours_minutes_left: String,
    pub hours_left: String,
    pub minutes_left: String,
    /// `{time}`: under a minute, "0:42 left".
    pub time_left: String,
    /// Names of the page's controls.
    pub pages: Vec<(PageAsk, String)>,
}

impl Default for BarLabels {
    fn default() -> Self {
        use PageAsk::*;
        let pages = [
            (Channels, "Channels"),
            (Next, "Up next"),
            (Episodes, "Episodes"),
            (Similar, "More like this"),
            (Sound, "Subtitles and audio"),
            (More, "Playback options"),
            (Guide, "Guide"),
            (Search, "Search"),
            (Pip, "Picture in picture"),
            (Record, "Record"),
            (Captions, "Subtitles"),
            (Favorite, "Favorite"),
            (MyList, "My List"),
            (StartOver, "Start over"),
            (LastChannel, "Last channel"),
            (PreviousItem, "Previous episode"),
            (NextItem, "Next episode"),
        ];
        Self {
            play: "Play".into(),
            pause: "Pause".into(),
            replay: "Replay".into(),
            back: "Back".into(),
            mute: "Mute".into(),
            unmute: "Unmute".into(),
            muted: "Muted".into(),
            volume: "Volume".into(),
            volume_percent: "Volume {percent}%".into(),
            fullscreen: "Fullscreen".into(),
            exit_fullscreen: "Exit fullscreen".into(),
            seek: "Seek".into(),
            skip_back: "Back 10 seconds".into(),
            skip_forward: "Forward 10 seconds".into(),
            previous_channel: "Previous channel".into(),
            next_channel: "Next channel".into(),
            start_over: "Start over".into(),
            live: "Live".into(),
            go_live: "Jump to live".into(),
            now: "Now".into(),
            buffering: "Buffering".into(),
            hours_minutes_left: "{h}h {m}m left".into(),
            hours_left: "{h}h left".into(),
            minutes_left: "{m}m left".into(),
            time_left: "{time} left".into(),
            pages: pages.map(|(ask, text)| (ask, text.to_string())).to_vec(),
        }
    }
}

impl BarLabels {
    fn page(&self, ask: PageAsk) -> &str {
        self.pages
            .iter()
            .find(|(a, _)| *a == ask)
            .map_or("", |(_, text)| text)
    }
}

/// Where playback is, as mpv reports it.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct BarState {
    pub paused: bool,
    pub buffering: bool,
    pub time: f64,
    pub duration: Option<f64>,
    /// What the player holds; on live TV, how far it can go back.
    pub seekable: Option<(f64, f64)>,
    /// 0..=100.
    pub volume: f64,
    pub muted: bool,
    pub fullscreen: bool,
}

/// Seconds the bar's keys, the arrows, J and L skip, and the arrows with Shift.
const SEEK_STEP: f64 = 10.0;
const SEEK_STEP_LARGE: f64 = 30.0;
/// Volume change per arrow press, in percent.
const VOLUME_STEP: f64 = 5.0;
/// mpv's cache runs a few seconds ahead even at the live edge
/// (`LIVE_EDGE_SLACK_MPV`).
const LIVE_EDGE_SLACK: f64 = 10.0;
/// A live window shorter than this is not worth seeking in.
const LIVE_WINDOW_MIN: f64 = 30.0;
/// mpv pauses this close to the end instead of ending.
const ENDED_EPSILON: f64 = 0.5;

impl BarState {
    /// The live rewind window, when there is one to seek in.
    fn rewind(&self) -> Option<(f64, f64)> {
        self.seekable
            .filter(|(start, end)| end - start >= LIVE_WINDOW_MIN)
    }

    /// A usable length.
    fn length(&self) -> Option<f64> {
        self.duration.filter(|d| d.is_finite() && *d > 0.0)
    }

    /// A title that has played to its end.
    fn ended(&self, is_live: bool) -> bool {
        !is_live
            && self.paused
            && self
                .length()
                .is_some_and(|d| self.time >= d - ENDED_EPSILON)
    }

    /// How far behind the live edge playback is, when that is worth saying.
    fn behind_live(&self) -> Option<f64> {
        let (_, end) = self.rewind()?;
        Some((end - self.time).max(0.0)).filter(|b| *b >= LIVE_EDGE_SLACK)
    }

    /// Whether the skip keys do anything: a title with a length, or a live
    /// stream that can go back (the page's `seekWindow`).
    fn can_seek(&self, is_live: bool) -> bool {
        (!is_live && self.length().is_some()) || self.rewind().is_some()
    }
}

/// `1:02:03` / `4:05`, as the page's `formatTime`.
fn format_time(seconds: f64) -> String {
    let s = if seconds.is_finite() && seconds > 0.0 {
        seconds as u64
    } else {
        0
    };
    let (h, m, s) = (s / 3600, s % 3600 / 60, s % 60);
    if h > 0 {
        format!("{h}:{m:02}:{s:02}")
    } else {
        format!("{m}:{s:02}")
    }
}
