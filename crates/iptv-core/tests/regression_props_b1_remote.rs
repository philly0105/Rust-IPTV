//! Property test for the phone remote's channel list (hardening run,
//! bugs-rust-1):
//!
//! - 2a309d8a: hiding or showing live groups and turning English only on or
//!   off left the published list stale until the next catalog change.

use iptv_core::events::BroadcastSink;
use iptv_core::model::{M3uOrigin, SourceKind};
use iptv_core::remote;
use iptv_core::rpc::RpcRouter;
use iptv_core::sources::{AddSourceArgs, M3uAddInput};
use iptv_core::{settings, AppState};
use proptest::prelude::*;
use proptest::test_runner::Config;
use serde_json::json;
use std::sync::Arc;
use std::time::{Duration, Instant};

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

async fn channel_names(http: &reqwest::Client, base: &str) -> Vec<String> {
    let all: serde_json::Value = http
        .get(format!("{base}/channels"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    all["channels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| c["name"].as_str().unwrap().to_string())
        .collect()
}

/// Waits up to 5 s for the list to read `want`; returns what it read last.
async fn settle(http: &reqwest::Client, base: &str, want: &[String]) -> Vec<String> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let names = channel_names(http, base).await;
        if names == want || Instant::now() >= deadline {
            return names;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

const GROUPS: [&str; 4] = ["News", "Sport", "Kids", "Music"];
const FOREIGN: &str = "RU | Новости";

proptest! {
    #![proptest_config(Config { cases: 6, max_shrink_iters: 8, failure_persistence: None, ..Config::default() })]

    /// 2a309d8a: after any change of the hidden live groups, and after
    /// English only is turned on, the published list holds exactly the
    /// visible channels.
    #[test]
    fn the_remote_list_follows_hidden_groups_and_english_only(
        sizes in prop::collection::vec(1usize..3, 2..=4),
        hidden in prop::collection::vec(any::<bool>(), 4),
        foreign in 1usize..3,
    ) {
        rt().block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let (sink, _events) = BroadcastSink::channel(64);
            let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
                .await
                .unwrap();
            let info = remote::start_on(state.clone(), 0).await.unwrap();
            let base = format!("{}/api/remote-control", info.url);
            let http = reqwest::Client::builder().timeout(Duration::from_secs(5)).build().unwrap();
            iptv_core::m3u::init(state.clone()).await.unwrap();

            // (name, group) in playlist order.
            let mut channels = Vec::new();
            for (g, n) in sizes.iter().enumerate() {
                for i in 0..*n {
                    channels.push((format!("{} {i}", GROUPS[g]), GROUPS[g].to_string()));
                }
            }
            for i in 0..foreign {
                channels.push((format!("Первый канал {i}"), FOREIGN.to_string()));
            }
            let mut text = String::from("#EXTM3U\n");
            for (i, (name, group)) in channels.iter().enumerate() {
                text.push_str(&format!("#EXTINF:-1 group-title=\"{group}\",{name}\nhttp://s.example/{i}.ts\n"));
            }
            let src = iptv_core::sources::add(
                state.clone(),
                AddSourceArgs {
                    kind: SourceKind::M3u,
                    name: "Pasted".into(),
                    auto_refresh: None,
                    m3u: Some(M3uAddInput {
                        origin: Some(M3uOrigin::Text),
                        text: Some(text),
                        ..Default::default()
                    }),
                    xtream: None,
                    stalker: None,
                },
            )
            .await
            .map_err(|e| e.error)
            .unwrap();
            let mut router = RpcRouter::new();
            remote::rpc::register(&mut router);
            iptv_core::catalog::rpc::register(&mut router);
            router
                .dispatch(state.clone(), "remote.publishSource", json!({ "sourceId": src.id }))
                .await
                .unwrap();
            let all: Vec<String> = channels.iter().map(|c| c.0.clone()).collect();
            prop_assert_eq!(channel_names(&http, &base).await, all);

            let hidden_groups: Vec<&str> = GROUPS[..sizes.len()]
                .iter()
                .zip(&hidden)
                .filter(|(_, h)| **h)
                .map(|(g, _)| *g)
                .collect();
            let ids: Vec<String> = hidden_groups.iter().map(|g| iptv_core::m3u::group_id(g)).collect();
            let hide = json!({ "sourceId": src.id, "contentType": "live", "hiddenIds": ids });
            router
                .dispatch(state.clone(), "catalog.setCategoriesHidden", hide)
                .await
                .unwrap();
            let visible: Vec<String> = channels
                .iter()
                .filter(|(_, g)| !hidden_groups.contains(&g.as_str()))
                .map(|c| c.0.clone())
                .collect();
            prop_assert_eq!(settle(&http, &base, &visible).await, visible.clone(), "hidden {:?}", hidden_groups);

            settings::update(&state, json!({ "englishOnly": true })).await.unwrap();
            let english: Vec<String> = channels
                .iter()
                .filter(|(_, g)| !hidden_groups.contains(&g.as_str()) && g != FOREIGN)
                .map(|c| c.0.clone())
                .collect();
            prop_assert_eq!(settle(&http, &base, &english).await, english);
            remote::stop(state.clone()).await.unwrap();
            Ok(())
        })?;
    }
}
