//! What the page tells the native player bar (`NativeBar` in
//! src/features/player/nativeBar.ts), and what it is told back when a press
//! needs the page: the `data-ctl` of the control to press there, or the key.
#![cfg(windows)]

use crate::player_bar::{BarInfo, BarLabels, PageAsk};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use windows::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, MAPVK_VK_TO_CHAR};

#[derive(Debug, Clone, Deserialize)]
pub struct Control {
    id: String,
    label: String,
    #[serde(default)]
    on: bool,
    #[serde(default)]
    disabled: bool,
}

#[derive(Debug, Clone, Deserialize)]
struct Programme {
    start: f64,
    end: f64,
    title: String,
    subtitle: Option<String>,
    next: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bar {
    title: String,
    subtitle: Option<String>,
    channel: Option<String>,
    number: Option<String>,
    no_guide: Option<String>,
    guide: Vec<Programme>,
    is_live: bool,
    can_zap: bool,
    accent: u32,
    locale: String,
    rtl: bool,
    ui_scale: f64,
    labels: HashMap<String, String>,
    controls: Vec<Control>,
}

/// The page's control for a press on the bar. `next` is the Up next panel on
/// a channel and the following episode on a title.
const CONTROLS: [(&str, PageAsk); 16] = [
    ("channels", PageAsk::Channels),
    ("episodes", PageAsk::Episodes),
    ("similar", PageAsk::Similar),
    ("sound", PageAsk::Sound),
    ("options", PageAsk::More),
    ("guide", PageAsk::Guide),
    ("search", PageAsk::Search),
    ("pip", PageAsk::Pip),
    ("record", PageAsk::Record),
    ("captions", PageAsk::Captions),
    ("favorite", PageAsk::Favorite),
    ("mylist", PageAsk::MyList),
    ("start-over", PageAsk::StartOver),
    ("last-channel", PageAsk::LastChannel),
    ("prev", PageAsk::PreviousItem),
    ("next", PageAsk::NextItem),
];

fn ask_of(id: &str, is_live: bool) -> Option<PageAsk> {
    if id == "next" && is_live {
        return Some(PageAsk::Next);
    }
    CONTROLS.iter().find(|(c, _)| *c == id).map(|(_, ask)| *ask)
}

/// What the page does for `ask` once it is open (`runAsk`).
pub fn page_ask(ask: PageAsk) -> Value {
    match ask {
        PageAsk::Number(digit) => {
            json!({"key": digit.to_string(), "code": format!("Digit{digit}")})
        }
        PageAsk::Next => json!({"ctl": "next"}),
        _ => CONTROLS
            .iter()
            .find(|(_, a)| *a == ask)
            .map_or(Value::Null, |(id, _)| json!({ "ctl": id })),
    }
}

/// A key the page is given again.
pub fn page_key(vk: u32, ctrl: bool, shift: bool, alt: bool) -> Value {
    let named = match vk {
        0x09 => Some("Tab"),
        0x0d => Some("Enter"),
        0x21 => Some("PageUp"),
        0x22 => Some("PageDown"),
        0x23 => Some("End"),
        0x24 => Some("Home"),
        0x25 => Some("ArrowLeft"),
        0x26 => Some("ArrowUp"),
        0x27 => Some("ArrowRight"),
        0x28 => Some("ArrowDown"),
        0x2e => Some("Delete"),
        0xb2 => Some("MediaStop"),
        _ => None,
    };
    // SAFETY: a table lookup with no side effects. The high bit marks a dead key.
    let typed = unsafe { MapVirtualKeyW(vk, MAPVK_VK_TO_CHAR) } & 0x7fff_ffff;
    let typed = char::from_u32(typed).filter(|c| !c.is_control());
    let (key, code) = match (named, typed) {
        (Some(name), _) => (name.to_string(), name.to_string()),
        (None, Some(c)) if c.is_ascii_uppercase() => (
            if shift {
                c.to_string()
            } else {
                c.to_ascii_lowercase().to_string()
            },
            format!("Key{c}"),
        ),
        (None, Some('/')) if shift => ("?".into(), "Slash".into()),
        (None, Some(c)) => (c.to_string(), String::new()),
        (None, None) => return Value::Null,
    };
    json!({"key": key, "code": code, "shift": shift, "ctrl": ctrl, "alt": alt})
}

impl Bar {
    /// The title of the programme on air at `now` (Unix seconds).
    pub fn on_air(&self, now: f64) -> Option<&str> {
        let on_air = self.guide.iter().find(|p| p.start <= now && now < p.end);
        on_air.map(|p| p.title.as_str())
    }

    /// The bar at `now` (Unix seconds): on live TV with the programme on air.
    pub fn info(&self, now: f64) -> BarInfo {
        let on_air = self.guide.iter().find(|p| p.start <= now && now < p.end);
        let asks = |keep: fn(&Control) -> bool| -> Vec<PageAsk> {
            self.controls
                .iter()
                .filter(|c| keep(c))
                .filter_map(|c| ask_of(&c.id, self.is_live))
                .collect()
        };
        // A title starts over natively.
        let mut pages = asks(|_| true);
        pages.retain(|a| self.is_live || *a != PageAsk::StartOver);
        BarInfo {
            title: on_air.map_or(&self.title, |p| &p.title).clone(),
            subtitle: on_air
                .and_then(|p| p.subtitle.clone())
                .or_else(|| self.subtitle.clone()),
            is_live: self.is_live,
            can_zap: self.can_zap,
            accent: self.accent,
            labels: self.labels(),
            pages,
            on: asks(|c| c.on),
            disabled: asks(|c| c.disabled),
            channel: on_air.and(self.channel.clone()),
            number: self.number.clone(),
            next: match on_air {
                Some(p) => p.next.clone(),
                None => self.no_guide.clone(),
            },
            programme: on_air.map(|p| (p.start, p.end)),
            locale: self.locale.clone(),
            rtl: self.rtl,
            ui_scale: self.ui_scale,
        }
    }

    fn labels(&self) -> BarLabels {
        let mut l = BarLabels::default();
        let slots = [
            ("play", &mut l.play),
            ("pause", &mut l.pause),
            ("replay", &mut l.replay),
            ("back", &mut l.back),
            ("mute", &mut l.mute),
            ("unmute", &mut l.unmute),
            ("muted", &mut l.muted),
            ("volume", &mut l.volume),
            ("volumePercent", &mut l.volume_percent),
            ("fullscreen", &mut l.fullscreen),
            ("exitFullscreen", &mut l.exit_fullscreen),
            ("seek", &mut l.seek),
            ("skipBack", &mut l.skip_back),
            ("skipForward", &mut l.skip_forward),
            ("previousChannel", &mut l.previous_channel),
            ("nextChannel", &mut l.next_channel),
            ("startOver", &mut l.start_over),
            ("live", &mut l.live),
            ("goLive", &mut l.go_live),
            ("buffering", &mut l.buffering),
            ("hoursMinutesLeft", &mut l.hours_minutes_left),
            ("hoursLeft", &mut l.hours_left),
            ("minutesLeft", &mut l.minutes_left),
            ("timeLeft", &mut l.time_left),
        ];
        for (key, slot) in slots {
            if let Some(text) = self.labels.get(key).filter(|t| !t.is_empty()) {
                slot.clone_from(text);
            }
        }
        for c in &self.controls {
            let Some(ask) = ask_of(&c.id, self.is_live).filter(|_| !c.label.is_empty()) else {
                continue;
            };
            l.pages.retain(|(a, _)| *a != ask);
            l.pages.push((ask, c.label.clone()));
        }
        l
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn bar(live: bool) -> Bar {
        serde_json::from_value(json!({
            "title": "BBC One", "channel": "BBC One", "noGuide": "No guide", "isLive": live,
            "canZap": live, "accent": 0x112233, "locale": "de", "rtl": false, "uiScale": 1.1,
            "guide": [
                {"start": 100.0, "end": 200.0, "title": "News", "next": "Next at 9"},
                {"start": 200.0, "end": 300.0, "title": "Film", "subtitle": "A film."},
            ],
            "labels": {"play": "Abspielen"},
            "controls": [
                {"id": "leave", "label": "Back"}, {"id": "start-over", "label": "Von vorn"},
                {"id": "next", "label": "Danach", "disabled": true}, {"id": "captions", "label": "UT", "on": true},
            ],
        }))
        .unwrap()
    }

    #[test]
    fn a_channel_moves_on_to_the_programme_on_air() {
        let b = bar(true);
        let first = b.info(150.0);
        assert_eq!(
            (first.title.as_str(), first.next.as_deref()),
            ("News", Some("Next at 9"))
        );
        assert_eq!(first.channel.as_deref(), Some("BBC One"));
        let second = b.info(200.0);
        assert_eq!(
            (second.title.as_str(), second.programme),
            ("Film", Some((200.0, 300.0)))
        );
        let after = b.info(300.0);
        assert_eq!(
            (after.title.as_str(), after.next.as_deref()),
            ("BBC One", Some("No guide"))
        );
        assert_eq!(
            after.channel, None,
            "a channel without a programme is its own headline"
        );
    }

    #[test]
    fn the_pages_controls_keep_their_order_state_and_words() {
        let live = bar(true).info(0.0);
        assert_eq!(
            live.pages,
            [PageAsk::StartOver, PageAsk::Next, PageAsk::Captions]
        );
        assert_eq!(
            (live.on, live.disabled),
            (vec![PageAsk::Captions], vec![PageAsk::Next])
        );
        assert_eq!(live.labels.play, "Abspielen");
        assert!(live
            .labels
            .pages
            .contains(&(PageAsk::Next, "Danach".into())));
        let film = bar(false).info(0.0);
        assert_eq!(film.pages, [PageAsk::NextItem, PageAsk::Captions]);
    }

    #[test]
    fn presses_name_the_pages_control_or_key() {
        assert_eq!(page_ask(PageAsk::More), json!({"ctl": "options"}));
        assert_eq!(page_ask(PageAsk::Next), json!({"ctl": "next"}));
        assert_eq!(page_ask(PageAsk::Number(7))["key"], "7");
        let k = page_key(0x4b, true, false, false);
        assert_eq!(
            (k["key"].as_str(), k["code"].as_str()),
            (Some("k"), Some("KeyK"))
        );
        assert_eq!(
            page_key(0x10, false, true, false),
            Value::Null,
            "Shift alone"
        );
    }
}
