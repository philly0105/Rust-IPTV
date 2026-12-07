//! Property test for a fixed player bug: mpv played live streams at the
//! live edge, starting on the first frame and resuming after a stall with
//! 1 s cached, so every hiccup froze the picture (4c9fdf73).

use iptv_core::model::{PlayerKind, PlayerSource, RequestHeaders};
use iptv_core::player::args::{loadfile_options, mpv_external_args, UserProbeOptions};
use proptest::prelude::*;
use serde_json::json;

fn source(
    url: String,
    kind: PlayerKind,
    title: String,
    ua: Option<String>,
    is_live: bool,
) -> PlayerSource {
    PlayerSource {
        url,
        kind,
        headers: ua.map(|ua| RequestHeaders {
            user_agent: Some(ua),
            referrer: None,
            origin: None,
        }),
        title,
        subtitle: None,
        poster_url: None,
        item_ref: None,
        episode_id: None,
        resume_seconds: None,
        is_live,
        is_radio: false,
    }
}

fn kind() -> impl Strategy<Value = PlayerKind> {
    prop_oneof![
        Just(PlayerKind::Hls),
        Just(PlayerKind::Direct),
        Just(PlayerKind::Dash),
    ]
}

const CUSHION: [&str; 2] = ["--cache-pause-initial=yes", "--cache-pause-wait=3"];

fn check(src: &PlayerSource, user_args: &str) -> Result<(), TestCaseError> {
    let ext = mpv_external_args(src, user_args);
    let opts = loadfile_options(src, UserProbeOptions::default());
    let sep = ext.iter().position(|a| a == "--").unwrap();
    if src.is_live {
        // Embedded mpv: the cushion is a per-file option of every live load.
        prop_assert_eq!(opts.get("cache-pause-initial"), Some(&json!("yes")));
        prop_assert_eq!(opts.get("cache-pause-wait"), Some(&json!("3")));
        // External mpv: the same flags, before the user's own arguments so
        // theirs still win.
        for flag in CUSHION {
            let at = ext[..sep].iter().position(|a| a == flag);
            prop_assert!(at.is_some(), "{} missing from {:?}", flag, ext);
            let user = ext[..sep]
                .iter()
                .position(|a| a.starts_with("--user-flag"))
                .unwrap_or(sep);
            prop_assert!(
                at.unwrap() < user,
                "{} after the user's args in {:?}",
                flag,
                ext
            );
        }
    } else {
        prop_assert!(!opts.contains_key("cache-pause-initial"));
        for flag in CUSHION {
            prop_assert!(!ext.iter().any(|a| a == flag), "{} on a VOD load", flag);
        }
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 128,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// Every live load, embedded or external, whatever its kind, title,
    /// headers or the user's mpv arguments, waits for a few seconds of
    /// stream before it starts and after each stall; a VOD load does not.
    #[test]
    fn live_loads_keep_a_cushion_for_any_source(
        path in "[a-z0-9/]{1,20}",
        kind in kind(),
        title in "[ A-Za-z0-9]{0,12}",
        ua in proptest::option::of("[A-Za-z0-9/.]{1,12}"),
        is_live in any::<bool>(),
        user in proptest::collection::vec("[a-z]{1,6}", 0..3),
    ) {
        let user_args = user
            .iter()
            .map(|u| format!("--user-flag-{u}"))
            .collect::<Vec<_>>()
            .join(" ");
        let src = source(format!("http://h/{path}"), kind, title, ua, is_live);
        check(&src, &user_args)?;
    }
}

/// The concrete case from the fix: an HLS live channel with no user args.
#[test]
fn a_live_hls_load_keeps_a_cushion() {
    let src = source(
        "http://h/live.m3u8".into(),
        PlayerKind::Hls,
        "News HD".into(),
        None,
        true,
    );
    check(&src, "").unwrap();
}
