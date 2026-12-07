//! Promises about the user's own data outside the backup file:
//!
//! - Removing a source deletes every `app_state` record kept for it, and
//!   none kept for another source whose id starts the same way. The list of
//!   those records is checked against the key prefixes the code writes.
//!   Its VOD pins, the channels kept for its removed recordings' files and
//!   the server meta held in memory go too.
//! - A `lists.*` call that fails changes nothing and announces nothing.
//! - Hiding a channel does not erase it from the watch statistics.
//! - `settings.update` calls that race never drop each other's changes,
//!   and neither does a module that changes settings while one runs
//!   (`downloads.setDir`, a backup merging guide addresses).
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
use std::time::Duration;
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
/// `every_key_prefix_in_the_code_is_listed` keeps this complete.
const PER_SOURCE_PREFIXES: [&str; 11] = [
    "stalker_token:",
    "backup_pending:",
    "account_status:",
    "xtream_fp:",
    "xtream_meta:",
    "stalker_fp:",
    "m3u_validators:",
    "m3u_import_version:",
    "m3u_staged:",
    "dl_conn_limit:",
    "dl_mirror:",
];

/// Literals in the core shaped like a key prefix that are not `app_state`
/// keys: `(prefix, what it is)`.
const NOT_APP_STATE_KEYS: [(&str, &str); 7] = [
    ("catchup:", "episode id of a catch-up download"),
    ("data:", "data URL scheme of a screenshot"),
    ("epg_unreadable:", "guide import error code"),
    ("extinf:", "M3U tag in a parser test"),
    ("id:", "tmdb_cache lookup key"),
    ("title:", "tmdb_cache lookup key"),
    ("server:", "error text a test looks for"),
];

/// Every literal shaped like an `app_state` key prefix, with where it is: a
/// lowercase name and a colon that open a Rust or SQL string and are
/// followed by its end, a placeholder or a LIKE `%`. That covers each way
/// the core writes one: `format!("m3u_staged:{source_id}")`, a
/// `const KEY_PREFIX: &str = "account_status:"`, `'xtream_fp:' || ?1` and
/// `LIKE 'backup_pending:%'`.
fn key_prefix_literals(
    files: &[(String, String)],
) -> std::collections::BTreeMap<String, Vec<String>> {
    let shape = regex::Regex::new(r#"["']([a-z][a-z0-9_]*:)["'{%]"#).unwrap();
    let mut found = std::collections::BTreeMap::<String, Vec<String>>::new();
    for (path, text) in files {
        for m in shape.captures_iter(text) {
            let at = m.get(1).unwrap();
            let line = text[..at.start()].lines().count();
            found
                .entry(at.as_str().to_string())
                .or_default()
                .push(format!("{path}:{line}"));
        }
    }
    found
}

/// The `.rs` files under `crates/iptv-core/src`, as `(src/..., text)`.
fn core_sources() -> Vec<(String, String)> {
    fn walk(dir: &Path, out: &mut Vec<(String, String)>) {
        for entry in std::fs::read_dir(dir).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, out);
            } else if path.extension().is_some_and(|e| e == "rs") {
                let rel = path.strip_prefix(env!("CARGO_MANIFEST_DIR")).unwrap();
                let rel = rel.to_string_lossy().replace('\\', "/");
                out.push((rel, std::fs::read_to_string(&path).unwrap()));
            }
        }
    }
    let mut out = Vec::new();
    walk(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut out);
    out
}

#[test]
fn the_key_scan_sees_every_way_a_key_is_written() {
    let made_up = r#"
        pub const KEY_PREFIX: &str = "one_prefix:";
        fn key(id: &str) -> String { format!("two:{id}") }
        const DROP: &str = "DELETE FROM app_state WHERE key = 'three:' || ?1";
        const PARKED: &str = "SELECT key FROM app_state WHERE key LIKE 'four:%'";
        const NOT_KEYS: [&str; 3] = ["http://host/x", "Failed: {e}", "a:b"];
    "#;
    let found = key_prefix_literals(&[("src/made_up.rs".into(), made_up.into())]);
    let prefixes: Vec<&str> = found.keys().map(String::as_str).collect();
    assert_eq!(prefixes, ["four:", "one_prefix:", "three:", "two:"]);
    assert_eq!(found["two:"], ["src/made_up.rs:3"]);
}

/// A per-source record left off [`PER_SOURCE_PREFIXES`] is one that
/// `sources.remove` may leave behind unnoticed, as the server meta
/// (`xtream_meta:`) once was. So every key-shaped literal in the core is
/// either listed there, and dropped by `sources::store::delete`, or named in
/// [`NOT_APP_STATE_KEYS`]; and neither list names what the code no longer
/// writes.
#[test]
fn every_key_prefix_in_the_code_is_listed() {
    let found = key_prefix_literals(&core_sources());
    let unlisted: Vec<String> = found
        .iter()
        .filter(|(p, _)| {
            !PER_SOURCE_PREFIXES.contains(&p.as_str())
                && !NOT_APP_STATE_KEYS.iter().any(|(n, _)| n == p)
        })
        .map(|(p, at)| format!("{p} at {}", at.join(", ")))
        .collect();
    assert!(
        unlisted.is_empty(),
        "key prefixes on neither list: {unlisted:?}. A per-source app_state \
         record goes in PER_SOURCE_PREFIXES and sources::store::delete drops \
         it; any other literal goes in NOT_APP_STATE_KEYS"
    );
    let stale: Vec<&str> = PER_SOURCE_PREFIXES
        .iter()
        .copied()
        .chain(NOT_APP_STATE_KEYS.iter().map(|(p, _)| *p))
        .filter(|p| !found.contains_key(*p))
        .collect();
    assert!(
        stale.is_empty(),
        "listed prefixes no longer in the code: {stale:?}"
    );
}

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

/// The server meta (clock offset, output formats) behind a source's
/// catch-up and stream URLs is read from memory first, then `app_state`.
/// Removing the source drops both, and an account call that ends after the
/// remove stores it again in neither.
#[tokio::test]
async fn removing_a_source_forgets_its_server_meta() {
    use iptv_core::xtream::meta::{self, ServerMeta};
    let (removed, kept) = ("src_1", "src_10");
    let a = app(&[removed, kept]).await;
    let server = ServerMeta {
        offset_seconds: 3600,
        allowed_output_formats: vec!["ts".into()],
        timezone: Some("Europe/Berlin".into()),
    };
    let store = |id: &'static str| {
        let (rt, m) = (meta::runtime(&a.state), server.clone());
        a.state.db_call(move |c| meta::store_meta(c, &rt, id, &m))
    };
    let load = |id: &'static str| {
        let rt = meta::runtime(&a.state);
        a.state.db_call(move |c| meta::load_meta(c, &rt, id))
    };
    store(removed).await.unwrap();
    store(kept).await.unwrap();
    assert_eq!(load(removed).await.unwrap().as_ref(), Some(&server));

    a.call("sources.remove", json!({ "id": removed })).await;
    let of_removed = |keys: HashSet<String>| -> Vec<String> {
        keys.into_iter()
            .filter(|k| {
                k.split_once(':').is_some_and(|(_, rest)| {
                    rest == removed || rest.starts_with(&format!("{removed}:"))
                })
            })
            .collect()
    };
    let left = of_removed(app_state_keys(&a).await);
    assert!(left.is_empty(), "{left:?} outlived the source");
    assert_eq!(load(removed).await.unwrap(), None, "meta kept in memory");
    assert_eq!(load(kept).await.unwrap().as_ref(), Some(&server));

    store(removed).await.unwrap();
    let left = of_removed(app_state_keys(&a).await);
    assert!(left.is_empty(), "{left:?} stored after the remove");
    assert_eq!(load(removed).await.unwrap(), None, "meta kept in memory");
}

/// A VOD pin names one source's copy of a title, and `vod_source_pins` has
/// no foreign key to cascade. Removing the source drops its pins, so Play
/// stops picking a copy that is gone; another source's pin stays.
#[tokio::test]
async fn removing_a_source_drops_its_vod_pins() {
    let (removed, kept) = ("src_1", "src_10");
    let a = app(&[removed, kept]).await;
    for (key, source) in [("heat|1995", removed), ("ronin|1998", kept)] {
        let movie = json!({ "sourceId": source, "contentType": "movie", "itemId": "7" });
        a.call("sourcePins.set", json!({ "matchKey": key, "ref": movie }))
            .await;
    }

    a.call("sources.remove", json!({ "id": removed })).await;

    let gone = a
        .call("sourcePins.get", json!({ "matchKey": "heat|1995" }))
        .await;
    assert_eq!(gone, Value::Null, "the pin outlived its source");
    let other = a
        .call("sourcePins.get", json!({ "matchKey": "ronin|1998" }))
        .await;
    assert_eq!(other["sourceId"], kept, "{other}");
}

/// The channel kept for each file of a removed recording (so hide mode can
/// leave the file out) has no foreign key to cascade. Removing the source
/// drops its rows, which hide nothing once its locks and catalog are gone;
/// another source's rows stay.
#[tokio::test]
async fn removing_a_source_drops_its_removed_recording_parts() {
    let (removed, kept) = ("src_1", "src_10");
    let a = app(&[removed, kept]).await;
    a.query(move |c| {
        for (path, source) in [("/rec/a.ts", removed), ("/rec/b.ts", kept)] {
            c.execute(
                "INSERT INTO removed_recording_parts (path, source_id, content_type, item_id)
                 VALUES (?1, ?2, 'live', '1')",
                params![path, source],
            )?;
        }
        Ok(())
    })
    .await;

    a.call("sources.remove", json!({ "id": removed })).await;

    let left: Vec<String> = a
        .query(|c| {
            let mut stmt =
                c.prepare("SELECT source_id FROM removed_recording_parts ORDER BY path")?;
            let rows = stmt.query_map([], |r| r.get(0))?;
            rows.collect()
        })
        .await;
    assert_eq!(left, [kept], "the rows outlived their source");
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
            json!({ "name": "Evening", "items": [list_item("s1", "1"), list_item("s1", "2")] }),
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
            json!({ "id": evening, "items": [list_item("s1", "3"), list_item("missing", "1")] }),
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
        // Swaps Evening's two channels before naming one it does not hold.
        (
            "lists.reorderItems",
            json!({ "id": evening, "refs": [live_ref("s1", "2"), live_ref("s1", "1"), live_ref("s1", "3")] }),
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

/// Holds SQLite's write lock from a separate connection for `hold`. A
/// settings write that starts meanwhile takes the settings writer lock and
/// then waits on the database with it, its change not yet in the cached
/// settings.
fn hold_db_write_lock(state: &AppState, hold: Duration) -> std::thread::JoinHandle<()> {
    let path = state.db_path();
    let (tx, rx) = std::sync::mpsc::channel();
    let h = std::thread::spawn(move || {
        let conn = Connection::open(path).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        tx.send(()).unwrap();
        std::thread::sleep(hold);
        conn.execute_batch("COMMIT").unwrap();
    });
    rx.recv().unwrap();
    h
}

/// Runs `cmd` on its own task; the task panics if the call fails.
fn spawn_call(a: &App, cmd: &'static str, args: Value) -> tokio::task::JoinHandle<()> {
    let (router, state) = (a.router.clone(), a.state.clone());
    tokio::spawn(async move {
        if let Err(e) = router.dispatch(state, cmd, args).await {
            panic!("{cmd} failed: {:?} {}", e.code, e.message);
        }
    })
}

/// A module that sets one field starts from the settings as they are once
/// it holds the writer lock: `downloads.setDir` called while a
/// `settings.update` is still writing keeps that update's change.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn set_dir_during_a_settings_update_keeps_the_update() {
    let a = app(&[]).await;
    let folder = a._dir.path().join("library");
    std::fs::create_dir_all(&folder).unwrap();
    let english_only = a.state.settings_snapshot().english_only;

    let held = hold_db_write_lock(&a.state, Duration::from_millis(1500));
    let update = spawn_call(
        &a,
        "settings.update",
        json!({ "patch": { "englishOnly": !english_only } }),
    );
    // Long enough for the update to reach the database; the folder change
    // then starts well before the database lets the update finish.
    tokio::time::sleep(Duration::from_millis(300)).await;
    let set_dir = spawn_call(
        &a,
        "downloads.setDir",
        json!({ "path": folder.to_string_lossy() }),
    );
    update.await.unwrap();
    set_dir.await.unwrap();
    held.join().unwrap();

    let now = a.state.settings_snapshot();
    assert_eq!(
        now.english_only, !english_only,
        "downloads.setDir put back the settings it read before the update landed"
    );
    assert_eq!(now.downloads_dir.as_deref(), folder.to_str());
}

/// A backup merged while a `settings.update` saves a guide address keeps
/// that address next to the backup's.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn backup_merge_during_a_settings_update_keeps_its_guide_address() {
    let a = app(&[]).await;
    let saved = "http://127.0.0.1:9/saved.xml";
    let restored = "http://127.0.0.1:9/restored.xml";
    let backup = json!({ "kind": "iptvnator-playlist-backup", "version": 1,
        "settings": { "epgUrls": [restored] }, "playlists": [] });

    let held = hold_db_write_lock(&a.state, Duration::from_millis(1500));
    let update = spawn_call(
        &a,
        "settings.update",
        json!({ "patch": { "epgUrls": [saved] } }),
    );
    tokio::time::sleep(Duration::from_millis(300)).await;
    let import = spawn_call(
        &a,
        "backup.import",
        json!({ "json": backup.to_string(), "mode": "merge" }),
    );
    update.await.unwrap();
    import.await.unwrap();
    held.join().unwrap();

    let urls = a.state.settings_snapshot().epg_urls;
    assert!(
        urls.iter().any(|u| u == saved),
        "the backup merge dropped the guide address saved meanwhile: {urls:?}"
    );
    assert!(urls.iter().any(|u| u == restored), "{urls:?}");
}

// ---------------------------------------------------------------------------
// now_ts
// ---------------------------------------------------------------------------

/// `YYYY-MM-DDTHH:MM:SS.mmmZ`: 24 characters, so timestamps sort as text.
fn assert_ts_form(ts: &str) {
    let parsed = chrono::NaiveDateTime::parse_from_str(ts, "%Y-%m-%dT%H:%M:%S%.3fZ");
    assert!(ts.len() == 24 && parsed.is_ok(), "{ts}");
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
