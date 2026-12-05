//! Promises about the user's own data outside the backup file:
//!
//! - Removing a source deletes every `app_state` record kept for it, and
//!   none kept for another source whose id starts the same way.
//! - A `lists.*` call that fails changes nothing and announces nothing.
//! - Hiding a channel does not erase it from the watch statistics.
//! - `settings.update` calls that race never drop each other's changes.
//! - `userstate::now_ts()` never repeats or goes back within the process,
//!   so "newest first" lists never tie on a live write.
//! - My List stops growing at its limit during an import, while rows it
//!   already holds still merge.

use iptv_core::error::RpcErrorCode;
use iptv_core::model::ContentType;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::watchlist::{self, WatchlistBackupEntry};
use iptv_core::{AppEvent, AppState, BroadcastSink};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::broadcast::Receiver;

struct App {
    _dir: tempfile::TempDir,
    state: Arc<AppState>,
    router: Arc<RpcRouter>,
    events: Receiver<AppEvent>,
}

async fn open(dir: &Path) -> (Arc<AppState>, Receiver<AppEvent>) {
    let (sink, events) = BroadcastSink::channel(1024);
    let state = AppState::new(dir.to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    (state, events)
}

/// A fresh app with the given sources, each holding live channels 1-3 in
/// category 1.
async fn app(sources: &[&str]) -> App {
    let dir = tempfile::tempdir().unwrap();
    let (state, events) = open(dir.path()).await;
    let ids: Vec<String> = sources.iter().map(|s| s.to_string()).collect();
    state
        .db_call(move |c| {
            for id in &ids {
                c.execute(
                    "INSERT INTO sources(id, kind, name, position, created_at, config_json)
                     VALUES (?1, 'xtream', ?1, 0, CURRENT_TIMESTAMP, '{}')",
                    [id],
                )?;
                for item in ["1", "2", "3"] {
                    c.execute(
                        "INSERT INTO items(source_id, content_type, item_id, category_id, title)
                         VALUES (?1, 'live', ?2, '1', ?3)",
                        params![id, item, format!("Channel {item}")],
                    )?;
                }
            }
            Ok(())
        })
        .await
        .unwrap();
    App {
        _dir: dir,
        state,
        router: Arc::new(build_router()),
        events,
    }
}

impl App {
    async fn call(&self, cmd: &str, args: Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args)
            .await
            .unwrap_or_else(|e| panic!("{cmd} failed: {:?} {}", e.code, e.message))
    }

    async fn fail(&self, cmd: &str, args: Value) -> RpcErrorCode {
        match self
            .router
            .dispatch(self.state.clone(), cmd, args.clone())
            .await
        {
            Ok(v) => panic!("{cmd} {args} should fail, got {v}"),
            Err(e) => e.code,
        }
    }

    async fn query<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    ) -> T {
        self.state.db_call(move |c| Ok(f(c)?)).await.unwrap()
    }

    /// Events of `kind` received since the last call (others are dropped).
    fn events_of(&mut self, kind: &str) -> usize {
        let mut n = 0;
        while let Ok(e) = self.events.try_recv() {
            if e.kind == kind {
                n += 1;
            }
        }
        n
    }
}

fn live_ref(source: &str, id: &str) -> Value {
    json!({ "sourceId": source, "contentType": "live", "itemId": id })
}

fn list_item(source: &str, id: &str) -> Value {
    json!({
        "ref": live_ref(source, id),
        "snapshot": { "title": format!("Channel {id}"), "contentType": "live" }
    })
}

// ---------------------------------------------------------------------------
// Source removal
// ---------------------------------------------------------------------------

/// `app_state` key prefixes of records kept per source (the source id
/// follows the prefix). `dl_mirror:` records add `:<copy hash>` after it.
const PER_SOURCE_PREFIXES: [&str; 10] = [
    "stalker_token:",
    "backup_pending:",
    "account_status:",
    "xtream_fp:",
    "stalker_fp:",
    "m3u_validators:",
    "m3u_import_version:",
    "m3u_staged:",
    "dl_conn_limit:",
    "dl_mirror:",
];

fn per_source_keys(id: &str) -> Vec<String> {
    PER_SOURCE_PREFIXES
        .iter()
        .map(|p| match *p {
            "dl_mirror:" => format!("{p}{id}:0123456789abcdef"),
            _ => format!("{p}{id}"),
        })
        .collect()
}

async fn app_state_keys(a: &App) -> HashSet<String> {
    a.query(|c| {
        let mut stmt = c.prepare("SELECT key FROM app_state")?;
        let keys = stmt
            .query_map([], |r| r.get(0))?
            .collect::<Result<HashSet<String>, _>>()?;
        Ok(keys)
    })
    .await
}

/// Records kept for a removed source (cached portal sessions, parked
/// backup state, download verdicts) would linger forever and could be
/// picked up by a later source that reuses the id. Removing a source drops
/// them all, and only its own: `src_10` starts with `src_1`, and `srcx1`
/// matches `src_1` as a SQL LIKE pattern.
#[tokio::test]
async fn removing_a_source_drops_its_app_state_records_only() {
    let removed = "src_1";
    let neighbours = ["src_10", "srcx1"];
    let a = app(&[removed, neighbours[0], neighbours[1]]).await;
    let mut all: Vec<String> = per_source_keys(removed);
    for n in neighbours {
        all.extend(per_source_keys(n));
    }
    a.query(move |c| {
        for key in &all {
            c.execute("INSERT INTO app_state(key, value) VALUES (?1, '{}')", [key])?;
        }
        Ok(())
    })
    .await;

    a.call("sources.remove", json!({ "id": removed })).await;

    let left = app_state_keys(&a).await;
    for key in per_source_keys(removed) {
        assert!(!left.contains(&key), "{key} outlived its source");
    }
    for n in neighbours {
        for key in per_source_keys(n) {
            assert!(left.contains(&key), "{key} went with another source");
        }
    }
}

// ---------------------------------------------------------------------------
// Failing lists.* calls
// ---------------------------------------------------------------------------

/// Every row of the two list tables, every column included.
async fn list_tables(a: &App) -> Vec<String> {
    a.query(|c| {
        let mut out = Vec::new();
        for table in ["custom_lists", "custom_list_items"] {
            let mut stmt = c.prepare(&format!("SELECT * FROM {table} ORDER BY rowid"))?;
            let n = stmt.column_count();
            let rows = stmt.query_map([], |r| {
                let mut row = vec![table.to_string()];
                for i in 0..n {
                    let v: rusqlite::types::Value = r.get(i)?;
                    row.push(format!("{v:?}"));
                }
                Ok(row.join(" | "))
            })?;
            for row in rows {
                out.push(row?);
            }
        }
        Ok(out)
    })
    .await
}

/// A list call that fails must leave the lists exactly as they were and
/// send no `lists.changed`, or the UI would refetch and show half a change
/// (a list created with only some of its channels).
#[tokio::test]
async fn failing_list_calls_write_nothing_and_announce_nothing() {
    let mut a = app(&["s1"]).await;
    let evening = a
        .call(
            "lists.create",
            json!({ "name": "Evening", "items": [list_item("s1", "1")] }),
        )
        .await;
    let evening = evening["id"].as_str().unwrap().to_string();
    let morning = a.call("lists.create", json!({ "name": "Morning" })).await;
    let morning = morning["id"].as_str().unwrap().to_string();
    assert_eq!(a.events_of(iptv_core::lists::CHANGED_EVENT), 2);
    // The failing cases below would change the order or the rail if they
    // wrote.
    let listed = a.call("lists.list", json!({})).await;
    let order: Vec<&str> = listed
        .as_array()
        .unwrap()
        .iter()
        .map(|l| l["id"].as_str().unwrap())
        .collect();
    assert_eq!(order, [evening.as_str(), morning.as_str()]);
    assert_eq!(listed[1]["onDashboard"], true);
    let before = list_tables(&a).await;

    let cases = [
        (
            "lists.create",
            json!({ "name": "Night", "items": [list_item("s1", "2"), list_item("missing", "1")] }),
            RpcErrorCode::NotFound,
        ),
        (
            "lists.create",
            json!({ "name": "evening" }),
            RpcErrorCode::Conflict,
        ),
        (
            "lists.addItems",
            json!({ "id": evening, "items": [list_item("s1", "2"), list_item("missing", "1")] }),
            RpcErrorCode::NotFound,
        ),
        // Also turns the dashboard rail off, so writing it before the name
        // check would show.
        (
            "lists.update",
            json!({ "id": morning, "name": "EVENING", "onDashboard": false }),
            RpcErrorCode::Conflict,
        ),
        // Morning sits second; a write before the "every list once" check
        // would move it first.
        (
            "lists.reorder",
            json!({ "ids": [morning] }),
            RpcErrorCode::Invalid,
        ),
        (
            "lists.reorderItems",
            json!({ "id": evening, "refs": [live_ref("s1", "3")] }),
            RpcErrorCode::Invalid,
        ),
    ];
    for (cmd, args, code) in cases {
        assert_eq!(a.fail(cmd, args.clone()).await, code, "{cmd} {args}");
        assert_eq!(list_tables(&a).await, before, "{cmd} {args} wrote");
        assert_eq!(
            a.events_of(iptv_core::lists::CHANGED_EVENT),
            0,
            "{cmd} {args} announced a change"
        );
    }
    assert_eq!(a.call("lists.list", json!({})).await, listed);
}

// ---------------------------------------------------------------------------
// Stats and hidden channels
// ---------------------------------------------------------------------------

fn today() -> String {
    iptv_core::stats::fmt_day(iptv_core::stats::utc_today())
}

async fn top_channels(a: &App) -> Vec<Value> {
    let v = a
        .call("stats.summary", json!({ "days": 7, "today": today() }))
        .await;
    v["topChannels"].as_array().unwrap().clone()
}

/// Hiding a channel tidies the channel list; it does not rewrite history.
/// Time already watched on a hidden channel stays in the stats top list.
#[tokio::test]
async fn hidden_channels_stay_in_the_stats_top_list() {
    let a = app(&["s1"]).await;
    let watched = live_ref("s1", "2");
    a.call(
        "stats.record",
        json!({ "ref": watched, "title": "Channel 2", "seconds": 120, "day": today() }),
    )
    .await;
    let top = top_channels(&a).await;
    assert_eq!(top.len(), 1, "{top:?}");
    assert_eq!(top[0]["ref"], watched);

    a.call(
        "channels.setHidden",
        json!({ "refs": [watched], "hidden": true }),
    )
    .await;
    let hidden = a
        .call(
            "channels.edits",
            json!({ "sourceId": "s1", "hiddenOnly": true }),
        )
        .await;
    assert_eq!(hidden.as_array().unwrap().len(), 1, "the channel is hidden");

    let top = top_channels(&a).await;
    assert_eq!(top.len(), 1, "hidden channel left the top list: {top:?}");
    assert_eq!(top[0]["ref"], watched);
    assert_eq!(top[0]["seconds"], 120);
}

// ---------------------------------------------------------------------------
// Concurrent settings.update
// ---------------------------------------------------------------------------

/// Two windows (or the UI and a module) may save different settings at the
/// same moment. Each `settings.update` patches the latest settings, so no
/// call loses a field another call just wrote, in memory or on disk.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_settings_updates_keep_every_field() {
    let a = app(&[]).await;
    let defaults = a.call("settings.get", json!({})).await;
    // Every on/off preference a backup carries: harmless to flip, and each
    // is its own field.
    let fields: Vec<&str> = iptv_core::backup::APP_SETTING_KEYS
        .into_iter()
        .filter(|k| defaults[*k].is_boolean())
        .collect();
    assert!(fields.len() >= 10, "{fields:?}");

    let mut expected = defaults.clone();
    for round in 0..3 {
        let barrier = Arc::new(tokio::sync::Barrier::new(fields.len()));
        let mut tasks = Vec::new();
        for field in &fields {
            let value = !expected[*field].as_bool().unwrap();
            expected[*field] = json!(value);
            let (router, state, barrier) = (a.router.clone(), a.state.clone(), barrier.clone());
            let patch = json!({ "patch": { *field: value } });
            tasks.push(tokio::spawn(async move {
                barrier.wait().await;
                router.dispatch(state, "settings.update", patch).await
            }));
        }
        for t in tasks {
            if let Err(e) = t.await.unwrap() {
                panic!("settings.update failed: {:?} {}", e.code, e.message);
            }
        }
        let now = a.call("settings.get", json!({})).await;
        for field in &fields {
            assert_eq!(now[*field], expected[*field], "round {round}: {field} lost");
        }
    }

    // On disk too: a restarted app reads every field back.
    let App {
        _dir: dir, state, ..
    } = a;
    drop(state);
    let (state, _events) = open(dir.path()).await;
    let reread = build_router()
        .dispatch(state, "settings.get", json!({}))
        .await
        .unwrap();
    for field in &fields {
        assert_eq!(reread[*field], expected[*field], "{field} lost on disk");
    }
}

// ---------------------------------------------------------------------------
// now_ts
// ---------------------------------------------------------------------------

/// `YYYY-MM-DDTHH:MM:SS.mmmZ`: 24 characters, so timestamps sort as text.
fn assert_ts_form(ts: &str) {
    assert_eq!(ts.len(), 24, "{ts}");
    let b = ts.as_bytes();
    for (i, c) in b.iter().enumerate() {
        let want = match i {
            4 | 7 => b'-',
            10 => b'T',
            13 | 16 => b':',
            19 => b'.',
            23 => b'Z',
            _ => {
                assert!(c.is_ascii_digit(), "{ts}");
                continue;
            }
        };
        assert_eq!(*c, want, "{ts}");
    }
}

fn stamps(n: usize) -> Vec<String> {
    (0..n).map(|_| iptv_core::userstate::now_ts()).collect()
}

fn assert_increasing(ts: &[String]) {
    for w in ts.windows(2) {
        assert!(w[0] < w[1], "{} is not after {}", w[1], w[0]);
    }
}

/// Recent, positions and continue watching sort newest first by these
/// stamps. Two writes in the same millisecond must still get different,
/// ordered stamps, from one thread or from several.
#[test]
fn now_ts_is_strictly_increasing_in_a_fixed_form() {
    let one = stamps(10_000);
    one.iter().for_each(|t| assert_ts_form(t));
    assert_increasing(&one);

    let threads: Vec<_> = (0..2)
        .map(|_| std::thread::spawn(|| stamps(5_000)))
        .collect();
    let mut all = HashSet::new();
    for t in threads {
        let ts = t.join().unwrap();
        assert_increasing(&ts);
        assert!(ts[0] > one[one.len() - 1], "went back after the first loop");
        all.extend(ts);
    }
    assert_eq!(all.len(), 10_000, "two threads got the same stamp");
}

// ---------------------------------------------------------------------------
// My List limit on import
// ---------------------------------------------------------------------------

fn my_list_row(id: &str, subtitle: Option<&str>, added_at: &str) -> WatchlistBackupEntry {
    WatchlistBackupEntry {
        source_id: "s1".into(),
        content_type: ContentType::Movie,
        item_id: id.into(),
        title: format!("Film {id}"),
        subtitle: subtitle.map(String::from),
        poster_url: None,
        added_at: added_at.into(),
        position: 0,
    }
}

/// My List holds at most `MAX_ENTRIES` titles. A backup import must not push
/// it past that, but a title already in the list still takes what the
/// backup adds to it (the earlier add date, a missing subtitle).
#[tokio::test]
async fn my_list_import_stops_adding_at_the_limit_and_still_merges() {
    let a = app(&["s1"]).await;
    let max = watchlist::MAX_ENTRIES;
    assert_eq!(max, 5_000, "the limit users are told about");
    let fill: Vec<WatchlistBackupEntry> = (0..max)
        .map(|i| my_list_row(&format!("m{i}"), None, "2026-09-01T00:00:00.000Z"))
        .collect();
    let added = a
        .state
        .db_call(move |c| watchlist::import_entries(c, &fill, false))
        .await
        .unwrap();
    assert_eq!(added as i64, max);

    let batch = vec![
        my_list_row("m0", Some("Director's cut"), "2020-01-01T00:00:00.000Z"),
        my_list_row("new-one", None, "2026-09-02T00:00:00.000Z"),
    ];
    let applied = a
        .state
        .db_call(move |c| watchlist::import_entries(c, &batch, false))
        .await
        .unwrap();
    assert_eq!(applied, 1, "only the merge applies");

    let (count, merged, new) = a
        .query(|c| {
            let count: i64 = c.query_row("SELECT COUNT(*) FROM watchlist", [], |r| r.get(0))?;
            let merged: (Option<String>, String) = c.query_row(
                "SELECT subtitle, added_at FROM watchlist WHERE source_id = 's1' AND item_id = 'm0'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let new: i64 = c.query_row(
                "SELECT COUNT(*) FROM watchlist WHERE item_id = 'new-one'",
                [],
                |r| r.get(0),
            )?;
            Ok((count, merged, new))
        })
        .await;
    assert_eq!(count, max, "My List grew past its limit");
    assert_eq!(
        merged,
        (
            Some("Director's cut".to_string()),
            "2020-01-01T00:00:00.000Z".to_string()
        ),
        "the merge into an existing title did not apply"
    );
    assert_eq!(new, 0, "a new title was added past the limit");
}
