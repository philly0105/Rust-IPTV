//! Property tests for guide bugs (hardening run, bugs-rust-1):
//!
//! - e3b7e93a: `epg.search` filtered its window on raw guide times, so a
//!   source's guide shift hid programmes it moved into the window and
//!   showed ones it moved out.
//! - 3311dc08: `epg.setMapping`, `epg.clearMapping`, `epg.setChannelShift`
//!   and `remote.publishSource` waited for the write lock holding a pooled
//!   connection, so a burst of them during an import starved reads.
//! - 5134db29: backups dropped per-channel guide shifts.

#[path = "m3u_support.rs"]
mod support;

use iptv_core::epg::query::{to_rfc3339, MAX_SHIFT_MINUTES};
use iptv_core::rpc::build_router;
use proptest::prelude::*;
use proptest::sample::select;
use proptest::test_runner::Config;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;
use std::time::{Duration, Instant};

fn cases(n: u32) -> Config {
    Config {
        cases: n,
        max_shrink_iters: 64,
        failure_persistence: None,
        ..Config::default()
    }
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap()
}

/// One guide programme: its channel's own `tvg-shift` in hours, and where
/// it starts relative to an edge of the search window.
#[derive(Debug, Clone)]
struct Programme {
    tvg_shift_hours: Option<i64>,
    near_end: bool,
    offset_minutes: i64,
    length_minutes: i64,
}

fn programme(with_tvg_shift: bool) -> impl Strategy<Value = Programme> {
    let shift = if with_tvg_shift {
        prop::option::of(-12i64..=12).boxed()
    } else {
        Just(None).boxed()
    };
    (shift, any::<bool>(), -16 * 60i64..16 * 60, 15i64..240).prop_map(
        |(tvg_shift_hours, near_end, offset_minutes, length_minutes)| Programme {
            tvg_shift_hours,
            near_end,
            offset_minutes,
            length_minutes,
        },
    )
}

/// Runs `epg.search` for "late" over [from, to) on source `s` whose guide
/// is shifted by `source_minutes`, with one channel per programme, by scan
/// and by index. Returns both hit sets as (item id, shifted start).
async fn search_both(
    source_minutes: i64,
    progs: &[Programme],
    from: i64,
    to: i64,
) -> [BTreeSet<(String, String)>; 2] {
    let env = support::env().await;
    let state = env.state.clone();
    let rows: Vec<(String, String, i64, i64)> = progs
        .iter()
        .enumerate()
        .map(|(i, p)| {
            let edge = if p.near_end { to } else { from };
            let start = edge + p.offset_minutes * 60;
            let extra = match p.tvg_shift_hours {
                Some(h) => json!({ "tvgShift": h.to_string() }).to_string(),
                None => "{}".to_string(),
            };
            (i.to_string(), extra, start, start + p.length_minutes * 60)
        })
        .collect();
    let epg_json = json!({ "shiftMinutes": source_minutes }).to_string();
    state
        .db_call(move |c| {
            c.execute(
                "INSERT INTO sources(id, kind, name, config_json, epg_json) VALUES ('s', 'm3u', 'S', '{}', ?1)",
                [epg_json],
            )?;
            c.execute(
                "INSERT INTO epg_sources(url, origin, status) VALUES ('http://g/x.xml', 'settings', 'ok')",
                [],
            )?;
            for (id, extra, start, stop) in rows {
                let guide = format!("ch{id}.tv");
                c.execute(
                    "INSERT INTO items(source_id, content_type, item_id, category_id, title, number, epg_channel_id, extra_json)
                     VALUES ('s', 'live', ?1, 'c', ?2, ?1, ?3, ?4)",
                    params![id, format!("Channel {id}"), guide, extra],
                )?;
                c.execute(
                    "INSERT INTO epg_channels(epg_url, channel_id, display_name) VALUES ('http://g/x.xml', ?1, ?1)",
                    [&guide],
                )?;
                c.execute(
                    "INSERT INTO epg_programs(epg_url, channel_id, start, stop, title) VALUES ('http://g/x.xml', ?1, ?2, ?3, 'Late Show')",
                    params![guide, start, stop],
                )?;
            }
            Ok(())
        })
        .await
        .unwrap();
    let router = build_router();
    let mut out: [BTreeSet<(String, String)>; 2] = Default::default();
    for (i, index) in [false, true].into_iter().enumerate() {
        if index {
            state
                .db_call(|c| iptv_core::epg::search::ensure_index(c, true))
                .await
                .unwrap();
        }
        let hits = router
            .dispatch(
                state.clone(),
                "epg.search",
                json!({
                    "sourceId": "s", "query": "late", "limit": 200,
                    "from": to_rfc3339(from), "to": to_rfc3339(to),
                }),
            )
            .await
            .unwrap();
        out[i] = hits
            .as_array()
            .unwrap()
            .iter()
            .map(|h| {
                (
                    h["ref"]["itemId"].as_str().unwrap().to_string(),
                    h["program"]["start"].as_str().unwrap().to_string(),
                )
            })
            .collect();
    }
    out
}

/// A window of two days from the top of the current hour.
fn window() -> (i64, i64) {
    let now = chrono::Utc::now().timestamp();
    let from = now - now % 3600;
    (from, from + 2 * 86_400)
}

proptest! {
    #![proptest_config(cases(24))]

    /// e3b7e93a: with only a source shift, the hits are exactly the
    /// programmes whose shifted times overlap the window, by scan and by
    /// index.
    #[test]
    fn guide_search_finds_what_the_source_shift_moves_into_the_window(
        source_minutes in -MAX_SHIFT_MINUTES as i64..=MAX_SHIFT_MINUTES as i64,
        progs in prop::collection::vec(programme(false), 1..12),
    ) {
        let (from, to) = window();
        let got = rt().block_on(search_both(source_minutes, &progs, from, to));
        let shift = source_minutes * 60;
        let want: BTreeSet<(String, String)> = progs
            .iter()
            .enumerate()
            .filter_map(|(i, p)| {
                let edge = if p.near_end { to } else { from };
                let start = edge + p.offset_minutes * 60 + shift;
                let stop = start + p.length_minutes * 60;
                (stop > from && start < to).then(|| (i.to_string(), to_rfc3339(start)))
            })
            .collect();
        prop_assert_eq!(&got[0], &want, "scan, source shift {}", source_minutes);
        prop_assert_eq!(&got[1], &want, "index, source shift {}", source_minutes);
    }

    /// e3b7e93a: with channels' own `tvg-shift` on top, every hit's shifted
    /// times overlap the window, and every hit of a channel without one is
    /// found.
    #[test]
    fn guide_search_hits_all_overlap_the_window_after_every_shift(
        source_minutes in -MAX_SHIFT_MINUTES as i64..=MAX_SHIFT_MINUTES as i64,
        progs in prop::collection::vec(programme(true), 1..12),
    ) {
        let (from, to) = window();
        let got = rt().block_on(search_both(source_minutes, &progs, from, to));
        let mut must = BTreeSet::new();
        let mut may = BTreeMap::new();
        for (i, p) in progs.iter().enumerate() {
            let edge = if p.near_end { to } else { from };
            let start = edge + p.offset_minutes * 60 + source_minutes * 60
                + p.tvg_shift_hours.unwrap_or(0) * 3600;
            let stop = start + p.length_minutes * 60;
            let inside = stop > from && start < to;
            may.insert(i.to_string(), (to_rfc3339(start), inside));
            if inside && p.tvg_shift_hours.is_none() {
                must.insert((i.to_string(), to_rfc3339(start)));
            }
        }
        for hits in &got {
            for (id, start) in hits {
                let (want_start, inside) = &may[id];
                prop_assert!(*inside, "channel {} shown outside the window at {}", id, start);
                prop_assert_eq!(start, want_start);
            }
            prop_assert!(must.is_subset(hits), "missing {:?}", must.difference(hits).collect::<Vec<_>>());
        }
    }
}

#[derive(Debug, Clone)]
enum GuideWrite {
    SetMapping(u8),
    ClearMapping(u8),
    SetShift(u8, i32),
    Publish(u8),
}

fn guide_write() -> impl Strategy<Value = GuideWrite> {
    prop_oneof![
        (0u8..20).prop_map(GuideWrite::SetMapping),
        (0u8..20).prop_map(GuideWrite::ClearMapping),
        (0u8..20, -120i32..=120).prop_map(|(i, m)| GuideWrite::SetShift(i, m)),
        (0u8..4).prop_map(GuideWrite::Publish),
    ]
}

impl GuideWrite {
    fn call(&self) -> (&'static str, Value) {
        let r =
            |i: &u8| json!({ "sourceId": "s1", "contentType": "live", "itemId": i.to_string() });
        match self {
            GuideWrite::SetMapping(i) => (
                "epg.setMapping",
                json!({ "ref": r(i), "epgChannelId": format!("ch{i}.tv") }),
            ),
            GuideWrite::ClearMapping(i) => ("epg.clearMapping", json!({ "ref": r(i) })),
            GuideWrite::SetShift(i, m) => {
                ("epg.setChannelShift", json!({ "ref": r(i), "minutes": m }))
            }
            GuideWrite::Publish(s) => (
                "remote.publishSource",
                json!({ "sourceId": format!("s{s}") }),
            ),
        }
    }
}

proptest! {
    #![proptest_config(Config { cases: 6, max_shrink_iters: 0, failure_persistence: None, ..Config::default() })]

    /// 3311dc08: any burst of guide mapping, shift and remote publish
    /// writes while an import holds the write lock leaves a read free.
    #[test]
    fn guide_writes_waiting_for_an_import_leave_reads_free(
        writes in prop::collection::vec(guide_write(), 9..16),
    ) {
        rt().block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let (sink, _rx) = iptv_core::BroadcastSink::channel(256);
            let state = iptv_core::AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
                .await
                .unwrap();
            state
                .db_call(|c| {
                    for s in 0..4 {
                        c.execute(
                            "INSERT INTO sources (id, kind, name, config_json) VALUES (?1, 'm3u', 'S', '{}')",
                            [format!("s{s}")],
                        )?;
                    }
                    Ok(())
                })
                .await
                .unwrap();
            let router = Arc::new(build_router());
            let holder = rusqlite::Connection::open(state.db_path()).unwrap();
            holder.execute_batch("BEGIN IMMEDIATE").unwrap();
            let long = iptv_core::db::long_write();
            let tasks: Vec<_> = writes
                .iter()
                .map(|w| {
                    let (cmd, args) = w.call();
                    let (st, r) = (state.clone(), router.clone());
                    tokio::spawn(async move { r.dispatch(st, cmd, args).await })
                })
                .collect();
            tokio::time::sleep(Duration::from_millis(500)).await;
            let started = Instant::now();
            let n: i64 = state
                .db_call(|c| Ok(c.query_row("SELECT count(*) FROM sources", [], |r| r.get(0))?))
                .await
                .unwrap();
            let waited = started.elapsed();
            holder.execute_batch("COMMIT").unwrap();
            for t in tasks {
                t.await.unwrap().unwrap();
            }
            drop(long);
            prop_assert_eq!(n, 4);
            prop_assert!(waited < Duration::from_secs(1), "a read waited {:?} behind {:?}", waited, writes);
            Ok(())
        })?;
    }
}

const INLINE_M3U: &str = "#EXTM3U\n\
#EXTINF:-1 tvg-id=\"news1\" group-title=\"News\",News One\nhttp://127.0.0.1:9/live/news1.ts\n";

fn backup_router() -> iptv_core::rpc::RpcRouter {
    let mut r = iptv_core::rpc::RpcRouter::new();
    iptv_core::backup::rpc::register(&mut r);
    r
}

proptest! {
    #![proptest_config(cases(16))]

    /// 5134db29: per-channel guide shifts survive a backup round trip;
    /// zero and out-of-range shifts are skipped on restore.
    #[test]
    fn channel_guide_shifts_survive_a_backup(
        shifts in prop::collection::btree_map(
            "[a-z0-9]{1,8}",
            prop_oneof![
                Just(0i64),
                -(MAX_SHIFT_MINUTES as i64)..=MAX_SHIFT_MINUTES as i64,
                select(&[-5000i64, -721, 721, 5000][..]),
            ],
            0..8,
        ),
        content_type in select(&["live", "radio"][..]),
    ) {
        rt().block_on(async {
            let env = support::env().await;
            let st = env.state.clone();
            let r = backup_router();
            let rows: Vec<Value> = shifts
                .iter()
                .map(|(id, m)| json!({ "contentType": content_type, "itemId": id, "shiftMinutes": m }))
                .collect();
            let manifest = json!({
                "kind": "iptvnator-playlist-backup",
                "version": 1,
                "playlists": [{
                    "portalType": "m3u", "exportedId": "m3u-s", "title": "Shifted M3U",
                    "source": { "kind": "text", "rawM3u": INLINE_M3U },
                    "userState": { "favorites": [], "recentlyViewed": [], "tsrustEpgShifts": rows }
                }]
            })
            .to_string();
            r.dispatch(st.clone(), "backup.import", json!({ "json": manifest, "mode": "merge" }))
                .await
                .unwrap_or_else(|e| panic!("backup.import failed: {}", e.message));
            let want: BTreeMap<String, i64> = shifts
                .iter()
                .filter(|(_, m)| **m != 0 && m.abs() <= MAX_SHIFT_MINUTES as i64)
                .map(|(id, m)| (id.clone(), *m))
                .collect();
            let stored: BTreeMap<String, i64> = st
                .db_call(|c| {
                    let mut s = c.prepare(
                        "SELECT item_id, shift_minutes FROM epg_channel_shift WHERE source_id = 'm3u-s'",
                    )?;
                    let rows = s.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?)))?;
                    Ok(rows.collect::<Result<_, _>>()?)
                })
                .await
                .unwrap();
            prop_assert_eq!(&stored, &want);
            let out = r
                .dispatch(st.clone(), "backup.export", json!({ "includeSecrets": false }))
                .await
                .unwrap();
            let exported: Value = serde_json::from_str(out["json"].as_str().unwrap()).unwrap();
            let back: BTreeMap<String, i64> = exported["playlists"][0]["userState"]["tsrustEpgShifts"]
                .as_array()
                .map(|a| {
                    a.iter()
                        .map(|s| (s["itemId"].as_str().unwrap().to_string(), s["shiftMinutes"].as_i64().unwrap()))
                        .collect()
                })
                .unwrap_or_default();
            prop_assert_eq!(back, want);
            Ok(())
        })?;
    }
}
