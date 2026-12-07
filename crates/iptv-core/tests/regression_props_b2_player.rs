//! Property tests for embedded mpv bugs fixed in 4a51a430 (the user's
//! `--hwdec`) and 2c69730e (the settable property allowlist).

use iptv_core::player::args::{embedded_mpv_args, mpv_pipe_name};
use iptv_core::player::embedded::{validate_command, validate_property, SETTABLE_PROPERTIES};
use proptest::prelude::*;
use serde_json::{json, Value};

/// Unrelated mpv options a user might put next to `--hwdec`.
fn other_args() -> impl Strategy<Value = Vec<&'static str>> {
    prop::collection::vec(
        prop::sample::select(vec![
            "--cache=yes",
            "--profile=gpu-hq",
            "--vo=gpu",
            "--deband",
            "--hwdec-codecs=all",
            "--sub-auto=fuzzy",
        ]),
        0..4,
    )
}

proptest! {
    /// 4a51a430: `--hwdec=auto-safe` was appended after the user's args, so
    /// mpv's last-wins rule overrode a decoder the user had picked.
    #[test]
    fn embedded_args_keep_any_user_hwdec(
        before in other_args(),
        after in other_args(),
        hwdec in prop::sample::select(vec![
            "--hwdec=d3d11va", "--hwdec=nvdec", "--hwdec=no", "--no-hwdec", "--hwdec=dxva2-copy",
        ]),
    ) {
        let user = before.iter().chain([&hwdec]).chain(after.iter()).copied().collect::<Vec<_>>().join(" ");
        let args = embedded_mpv_args(1, &mpv_pipe_name(1), &user, 50.0, false);
        let last = args.iter().rev().find(|a| a.starts_with("--hwdec=") || *a == "--no-hwdec");
        prop_assert_eq!(last.map(String::as_str), Some(hwdec), "{:?}", args);
    }

    /// 4a51a430: without a user choice `auto-safe` is still the default.
    #[test]
    fn embedded_args_default_to_auto_safe(args in other_args()) {
        let out = embedded_mpv_args(1, &mpv_pipe_name(1), &args.join(" "), 50.0, false);
        prop_assert!(out.contains(&"--hwdec=auto-safe".to_string()), "{:?}", out);
    }

    /// 2c69730e: any non-empty property name could be set from the UI,
    /// including ones that write files (`stream-record`, `dump-cache`,
    /// `screenshot-directory`) or load scripts.
    #[test]
    fn only_ui_properties_can_be_set(
        name in prop_oneof![
            "[a-z][a-z0-9-]{0,24}",
            prop::sample::select(vec![
                "stream-record", "screenshot-directory", "script-opts", "input-ipc-server",
                "watch-later-directory", "log-file", "scripts", "include",
            ]).prop_map(str::to_string),
        ].prop_filter("not settable", |n| !SETTABLE_PROPERTIES.contains(&n.as_str())),
        command in prop::sample::select(vec!["set", "set_property", "add", "cycle", "cycle-values"]),
    ) {
        prop_assert!(validate_property(&name).is_err(), "{}", name);
        let cmd: Vec<Value> = vec![json!(command), json!(name), json!("x")];
        prop_assert!(validate_command(&cmd).is_err(), "{:?}", cmd);
    }

    /// The allowlist itself stays settable, also with surrounding spaces.
    #[test]
    fn ui_properties_stay_settable(
        name in prop::sample::select(SETTABLE_PROPERTIES.to_vec()),
        pad in prop::sample::select(vec!["", " "]),
    ) {
        prop_assert!(validate_property(&format!("{pad}{name}{pad}")).is_ok(), "{}", name);
    }
}

/// The concrete cases from the fixes.
#[test]
fn player_regression_seeds() {
    let args = embedded_mpv_args(1, &mpv_pipe_name(1), "--hwdec=d3d11va", 50.0, false);
    assert!(!args.contains(&"--hwdec=auto-safe".to_string()), "{args:?}");
    assert!(validate_property("stream-record").is_err());
    assert!(validate_command(&[
        json!("set_property"),
        json!("stream-record"),
        json!("C:/x.ts")
    ])
    .is_err());
}
