//! Property tests for fixed recording bugs: the server's refusal of a
//! manifest stream says why (43628225), and the channels kept for removed
//! recordings' files are forgotten once the files or their source go
//! (530fadd7).

#[path = "m3u_support.rs"]
mod support;

use iptv_core::error::RpcErrorCode;
use iptv_core::model::{ContentType, ItemRef};
use iptv_core::recording::engine::{force_engine, Engine};
use iptv_core::recording::store::{self, RecordingRow};
use iptv_core::recording::{self, library, RecordingKind, RecordingStatus};
use iptv_core::rpc::RpcRouter;
use iptv_core::AppState;
use proptest::prelude::*;
use serde_json::json;
use std::collections::BTreeSet;
use std::path::Path;
use std::sync::Arc;
use support::*;

fn config(cases: u32) -> ProptestConfig {
    ProptestConfig {
        cases,
        max_shrink_iters: 32,
        failure_persistence: None,
        ..ProptestConfig::default()
    }
}

fn block_on<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(f)
}

/// A manifest URL the server's HTTP copy cannot record: an HLS or DASH
/// path (any case), on example.com (never resolved: the refusal comes
/// first), with or without a query.
fn manifest_url() -> impl Strategy<Value = String> {
    (
        proptest::collection::vec("[a-z0-9]{1,8}", 0..4),
        "[a-zA-Z0-9_-]{1,10}",
        prop_oneof![
            Just("m3u8"),
            Just("M3U8"),
            Just("m3u"),
            Just("mpd"),
            Just("Mpd")
        ],
        proptest::option::of("[a-z]{1,5}=[a-z0-9]{1,6}"),
    )
        .prop_map(|(dirs, name, ext, query)| {
            let mut url = String::from("http://example.com/");
            for d in dirs {
                url.push_str(&d);
                url.push('/');
            }
            url.push_str(&format!("{name}.{ext}"));
            if let Some(q) = query {
                url.push('?');
                url.push_str(&q);
            }
            url
        })
}

async fn server_refusal_case(url: String, add_rule: bool) -> Result<(), TestCaseError> {
    let env = env().await;
    let text = format!("#EXTM3U\n#EXTINF:-1 tvg-id=\"alpha\",Alpha\n{url}\n");
    let src = add_text(&env.state, "Rec", &text).await;
    let list = router()
        .dispatch(
            env.state.clone(),
            "catalog.channels",
            json!({"sourceId": src.id}),
        )
        .await
        .unwrap();
    let item = list["items"][0]["ref"].clone();
    iptv_core::http::ServerMode::install(&env.state, false).expect("server mode");
    // A forced mpv makes the capability check pass, as on a server with mpv.
    force_engine(
        &env.state,
        Some(Engine::Mpv(env.dir.path().join("no-mpv.exe"))),
    );
    let mut r = RpcRouter::new();
    recording::rpc::register(&mut r);
    let (cmd, args) = if add_rule {
        (
            "recordings.addRule",
            json!({"ref": item, "channelName": "Alpha", "title": "News"}),
        )
    } else {
        (
            "recordings.schedule",
            json!({"ref": item, "channelName": "Alpha", "durationMinutes": 1}),
        )
    };
    let err = r.dispatch(env.state.clone(), cmd, args).await.unwrap_err();
    prop_assert_eq!(err.code, RpcErrorCode::Unsupported, "{} {}", cmd, url);
    prop_assert_eq!(
        err.details,
        Some(json!({"errorCode": "serverHttpOnly"})),
        "{} {}",
        cmd,
        url
    );
    Ok(())
}

proptest! {
    #![proptest_config(config(10))]

    /// In server mode, scheduling or adding a rule for any HLS or DASH
    /// channel keeps the `unsupported` code and carries
    /// `details.errorCode = serverHttpOnly`, so the UI can say why.
    #[test]
    fn server_refusal_of_any_manifest_url_carries_server_http_only(
        url in manifest_url(),
        add_rule in any::<bool>(),
    ) {
        block_on(server_refusal_case(url, add_rule))?;
    }
}

/// The concrete case from the fix.
#[test]
fn server_refusal_carries_server_http_only_for_the_fixed_case() {
    for add_rule in [false, true] {
        block_on(server_refusal_case(
            "http://example.com/live/a.m3u8".into(),
            add_rule,
        ))
        .unwrap();
    }
}

fn row(id: &str, source: &str, parts: Vec<String>) -> RecordingRow {
    RecordingRow {
        id: id.into(),
        item_ref: ItemRef::new(source, ContentType::Live, "1"),
        channel_name: "Chan".into(),
        title: Some("Show".into()),
        kind: RecordingKind::Programme,
        start_at: 1_800_000_000,
        end_at: 1_800_003_600,
        padding_before: 0,
        padding_after: 0,
        status: RecordingStatus::Completed,
        error_message: None,
        parts,
        bytes: 0,
        started_at: Some(1_800_000_000),
        ended_at: Some(1_800_003_600),
        engine: Some("http".into()),
        created_at: 1,
        rule_id: None,
    }
}

async fn kept(state: &Arc<AppState>) -> BTreeSet<String> {
    state
        .db_call(|c| store::removed_parts(c))
        .await
        .unwrap()
        .into_iter()
        .collect()
}

fn s(p: &Path) -> String {
    p.to_string_lossy().into_owned()
}

async fn listing_case(present: Vec<bool>, folder_away: bool) -> Result<(), TestCaseError> {
    let env = env().await;
    bare_source(&env.state, "s1").await;
    let dir = recording::dir(&env.state);
    std::fs::create_dir_all(&dir).unwrap();
    let paths: Vec<String> = (0..present.len())
        .map(|i| s(&dir.join(format!("part-{i}.ts"))))
        .collect();
    for (p, here) in paths.iter().zip(&present) {
        if *here {
            std::fs::write(p, b"ts").unwrap();
        }
    }
    let r = row("gone-row", "s1", paths.clone());
    env.state
        .db_call(move |c| store::keep_removed_parts(c, &r))
        .await
        .unwrap();
    let away = dir.with_file_name("recordings-away");
    if folder_away {
        std::fs::rename(&dir, &away).unwrap();
    }
    library::list(&env.state).await.unwrap();
    env.state.flush_background_writes().await;
    if folder_away {
        std::fs::rename(&away, &dir).unwrap();
    }
    let want: BTreeSet<String> = paths
        .iter()
        .zip(&present)
        .filter(|(_, here)| **here || folder_away)
        .map(|(p, _)| p.clone())
        .collect();
    prop_assert_eq!(kept(&env.state).await, want);
    Ok(())
}

proptest! {
    #![proptest_config(config(10))]

    /// A listing forgets the channel kept for every removed recording's
    /// file that is gone from a readable recordings folder, keeps the rest,
    /// and forgets nothing while the folder itself is away.
    #[test]
    fn listing_forgets_kept_channels_of_files_gone_from_a_readable_folder(
        present in proptest::collection::vec(any::<bool>(), 1..6),
        folder_away in any::<bool>(),
    ) {
        block_on(listing_case(present, folder_away))?;
    }
}

/// The concrete case from the fix: a file deleted outside the app is
/// forgotten at the next listing.
#[test]
fn listing_forgets_a_kept_channel_whose_file_went() {
    block_on(listing_case(vec![true, false, true], false)).unwrap();
}

async fn delete_case(name: String, upper: bool, slashes: bool) -> Result<(), TestCaseError> {
    let env = env().await;
    bare_source(&env.state, "s1").await;
    let dir = recording::dir(&env.state);
    std::fs::create_dir_all(&dir).unwrap();
    let path = s(&dir.join(&name));
    // The removed recording kept its channel under another spelling of the
    // same path (Windows matches paths without case, either slash).
    let mut spelled = path.clone();
    if cfg!(windows) {
        if upper {
            spelled = spelled.to_uppercase();
        }
        if slashes {
            spelled = spelled.replace('\\', "/");
        }
    }
    let removed = row("removed", "s1", vec![spelled.clone()]);
    // A later recording took the free name; its file is gone too.
    let later = row("later", "s1", vec![path.clone()]);
    env.state
        .db_call(move |c| {
            store::keep_removed_parts(c, &removed)?;
            store::insert_recording(c, &later)
        })
        .await
        .unwrap();
    prop_assert_eq!(kept(&env.state).await, BTreeSet::from([spelled]));
    let id = format!("r.later.{}", hex::encode(name.as_bytes()));
    library::delete(&env.state, &id).await.unwrap();
    prop_assert!(
        kept(&env.state).await.is_empty(),
        "the channel kept at {} outlived its file",
        path
    );
    Ok(())
}

proptest! {
    #![proptest_config(config(10))]

    /// Deleting a file in My Videos forgets the channel a removed recording
    /// kept at its path, whatever the spelling of that path.
    #[test]
    fn deleting_a_file_forgets_the_channel_kept_at_its_path(
        name in "[a-zA-Z0-9 _-]{1,12}\\.ts",
        upper in any::<bool>(),
        slashes in any::<bool>(),
    ) {
        block_on(delete_case(name, upper, slashes))?;
    }
}

async fn source_case(
    sources: usize,
    parts: Vec<(usize, bool)>,
    remove: usize,
) -> Result<(), TestCaseError> {
    let env = env().await;
    // Sources s0..s{sources-1} exist; a part may name a source that never
    // existed (`gone` picks one past them).
    for i in 0..sources {
        bare_source(&env.state, &format!("s{i}")).await;
    }
    let dir = recording::dir(&env.state);
    let mut want: BTreeSet<String> = BTreeSet::new();
    let remove = format!("s{}", remove % sources);
    for (n, (src, gone)) in parts.into_iter().enumerate() {
        let source = if gone {
            format!("x{src}")
        } else {
            format!("s{}", src % sources)
        };
        let path = s(&dir.join(format!("p{n}.ts")));
        if !gone && source != remove {
            want.insert(path.clone());
        }
        let r = row(&format!("r{n}"), &source, vec![path]);
        env.state
            .db_call(move |c| store::keep_removed_parts(c, &r))
            .await
            .unwrap();
    }
    iptv_core::sources::remove(&env.state, &remove)
        .await
        .unwrap();
    prop_assert_eq!(kept(&env.state).await, want);
    Ok(())
}

proptest! {
    #![proptest_config(config(10))]

    /// No channel is kept for a recording whose source is gone, and removing
    /// a source forgets the channels kept for its recordings' files.
    #[test]
    fn kept_channels_never_outlive_their_source(
        sources in 1usize..4,
        parts in proptest::collection::vec((0usize..4, any::<bool>()), 1..8),
        remove in 0usize..4,
    ) {
        block_on(source_case(sources, parts, remove))?;
    }
}
