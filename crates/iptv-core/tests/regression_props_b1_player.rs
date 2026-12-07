//! Property tests for playback and recording bugs (hardening run,
//! bugs-rust-1):
//!
//! - b9b00d7b: a fractional resume position (8.967) made `mpv.load` refuse
//!   the source.
//! - 41f86e23: `mpv.state` and `mpv.detach` refused any arguments as
//!   invalid before saying what was wrong.
//! - 789fce29: the server's HTTP-only refusal of a recording had no error
//!   code.
//! - 5134db29: Xtream stream and catch-up links dropped the source's own
//!   headers, and `validate_xtream` took header values HTTP cannot carry.

use iptv_core::error::{CoreError, RpcErrorCode};
use iptv_core::model::{PlayerSource, RequestHeaders, XtreamSourceConfig};
use iptv_core::recording::{engine, error_code};
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::sources::validate_xtream;
use iptv_core::{AppState, BroadcastSink};
use proptest::prelude::*;
use serde_json::{json, Value};
use std::sync::Arc;

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

async fn app(is_desktop: bool) -> (tempfile::TempDir, Arc<AppState>) {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _rx) = BroadcastSink::channel(1024);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), is_desktop)
        .await
        .unwrap();
    (dir, state)
}

fn source_with_resume(resume: Value) -> Result<PlayerSource, serde_json::Error> {
    serde_json::from_value(json!({
        "url": "http://h/x", "kind": "direct", "title": "X", "resumeSeconds": resume,
    }))
}

proptest! {
    /// b9b00d7b: any finite resume position, whole or not, is taken and
    /// truncated to whole seconds.
    #[test]
    fn player_source_takes_any_fractional_resume_position(secs in 0.0f64..1.0e8) {
        let src = source_with_resume(json!(secs));
        prop_assert!(src.is_ok(), "{}: {:?}", secs, src.err());
        prop_assert_eq!(src.unwrap().resume_seconds, Some(secs.trunc() as i64));
    }

    /// b9b00d7b: whole positions keep their value.
    #[test]
    fn player_source_keeps_a_whole_resume_position(secs in 0i64..1_000_000_000) {
        let src = source_with_resume(json!(secs)).unwrap();
        prop_assert_eq!(src.resume_seconds, Some(secs));
    }
}

#[test]
fn player_source_takes_a_fractional_resume_position_seed() {
    let src = source_with_resume(json!(8.967)).unwrap();
    assert_eq!(src.resume_seconds, Some(8));
}

fn json_value() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        any::<i64>().prop_map(|n| json!(n)),
        "[a-z]{0,8}".prop_map(Value::String),
    ];
    leaf.prop_recursive(3, 16, 4, |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..4).prop_map(Value::Array),
            prop::collection::btree_map("[a-z]{1,6}", inner, 0..4)
                .prop_map(|m| Value::Object(m.into_iter().collect())),
        ]
    })
}

fn player_router() -> RpcRouter {
    let mut r = RpcRouter::new();
    iptv_core::player::rpc::register(&mut r);
    r
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(48))]

    /// 41f86e23: `mpv.state` and `mpv.detach` look at no arguments, so in
    /// server mode they answer Unsupported, never Invalid, whatever is sent.
    #[test]
    fn mpv_state_and_detach_take_any_arguments(args in json_value()) {
        let rt = rt();
        rt.block_on(async {
            let (_d, state) = app(false).await;
            let r = player_router();
            for cmd in ["mpv.state", "mpv.detach"] {
                let err = r.dispatch(state.clone(), cmd, args.clone()).await.unwrap_err();
                prop_assert_eq!(err.code, RpcErrorCode::Unsupported, "{} {}: {:?}", cmd, args, err);
            }
            Ok(())
        })?;
    }
}

proptest! {
    /// 789fce29: the server's HTTP-only refusal maps to `serverHttpOnly`,
    /// bare or inside whatever text wraps it.
    #[test]
    fn server_http_only_refusal_has_its_code_in_any_wrapping(
        before in "\\PC{0,40}",
        after in "\\PC{0,40}",
    ) {
        let msg = format!("{before}{}{after}", engine::SERVER_HTTP_ONLY_MESSAGE);
        prop_assert_eq!(error_code(&msg), Some("serverHttpOnly"));
        let wrapped = CoreError::Unsupported(msg).to_string();
        prop_assert_eq!(error_code(&wrapped), Some("serverHttpOnly"));
    }
}

/// A header value HTTP can carry: printable ASCII, no space at either end.
fn header_value() -> impl Strategy<Value = String> {
    "[!-~]([ -~]{0,20}[!-~])?"
}

/// A control character HTTP refuses in a header value.
fn control_char() -> impl Strategy<Value = char> {
    prop_oneof![
        (0u8..9).prop_map(char::from),
        (10u8..32).prop_map(char::from),
        Just('\x7f')
    ]
}

fn xtream_config(headers: RequestHeaders) -> XtreamSourceConfig {
    XtreamSourceConfig {
        // A closed local port: catch-up asks the server its clock once and
        // must fail fast rather than wait on a name lookup.
        server_url: "http://127.0.0.1:1".into(),
        username: "u".into(),
        password: "p".into(),
        headers,
    }
}

proptest! {
    /// 5134db29: a header value with a line break or another control
    /// character inside is refused when the source is saved.
    #[test]
    fn validate_xtream_refuses_control_characters_in_any_header(
        (head, tail) in (header_value(), header_value()),
        bad in control_char(),
        which in 0usize..3,
    ) {
        let value = format!("{head}{bad}{tail}");
        let mut headers = RequestHeaders::default();
        *[&mut headers.user_agent, &mut headers.referrer, &mut headers.origin][which] = Some(value.clone());
        let out = validate_xtream(xtream_config(headers));
        prop_assert!(matches!(out, Err(CoreError::Invalid(_))), "{:?}: {:?}", value, out);
    }

    /// The other side: printable values are kept.
    #[test]
    fn validate_xtream_keeps_printable_headers(ua in header_value()) {
        let headers = RequestHeaders { user_agent: Some(ua.clone()), ..Default::default() };
        let out = validate_xtream(xtream_config(headers)).unwrap();
        prop_assert_eq!(out.headers.user_agent, Some(ua));
    }
}

fn headers_strategy() -> impl Strategy<Value = RequestHeaders> {
    (
        prop::option::of(header_value()),
        prop::option::of(header_value()),
        prop::option::of(header_value()),
    )
        .prop_map(|(user_agent, referrer, origin)| RequestHeaders {
            user_agent,
            referrer,
            origin,
        })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(8))]

    /// 5134db29: live, movie and catch-up links of an Xtream source carry
    /// the source's own headers (none when it has none), so playback,
    /// downloads and recordings send them.
    #[test]
    fn xtream_stream_links_carry_the_source_headers(headers in headers_strategy()) {
        let rt = rt();
        rt.block_on(async {
            let (_d, state) = app(false).await;
            let cfg = serde_json::to_string(&xtream_config(headers.clone())).unwrap();
            state
                .db_call(move |c| {
                    c.execute(
                        "INSERT INTO sources (id, kind, name, config_json) VALUES ('x', 'xtream', 'X', ?1)",
                        [cfg],
                    )?;
                    Ok(())
                })
                .await
                .unwrap();
            let want = if headers.is_empty() { Value::Null } else { serde_json::to_value(&headers).unwrap() };
            let r = build_router();
            let item = |ct: &str, id: &str| json!({"sourceId": "x", "contentType": ct, "itemId": id});
            let start = (chrono::Utc::now() - chrono::Duration::hours(2)).to_rfc3339();
            for (cmd, args) in [
                ("xtream.streamUrl", json!({"ref": item("live", "101")})),
                ("xtream.streamUrl", json!({"ref": item("movie", "202")})),
                ("xtream.catchupUrl", json!({"ref": item("live", "101"), "start": start, "durationMinutes": 30})),
            ] {
                let src = r.dispatch(state.clone(), cmd, args.clone()).await
                    .unwrap_or_else(|e| panic!("{cmd} {args}: {e:?}"));
                prop_assert_eq!(&src["headers"], &want, "{} {}", cmd, args);
            }
            Ok(())
        })?;
    }
}
