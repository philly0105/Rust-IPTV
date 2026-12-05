//! Promises the backup file makes to the user:
//!
//! - Stalker portal secrets (password and both signatures) leave the machine
//!   only when the user asks for secrets in the export.
//! - A v1 backup with fields this version does not know (a newer app, or
//!   IPTVnator, wrote it) imports exactly as the same file without them.
//! - Phone pairing (paired devices and their session token hashes) is never
//!   written to a backup or returned by `settings.get`: a backup handed to
//!   someone else must not let their phone control this app.
//! - A backup import tells open windows that My List changed whenever it
//!   applied a My List row, and always after a replace (which empties it).
//!
//! Catalogs come from the real m3u importer (embedded playlist text) and from
//! stand-in Xtream and Stalker importers, so nothing touches the network.

use iptv_core::model::{ImportSummary, Source, SourceKind};
use iptv_core::remote::{self, pairing};
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::sources::{register_importer, Importer};
use iptv_core::{AppEvent, AppState, BroadcastSink, CoreResult};
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::sync::Arc;
use tokio::sync::broadcast::Receiver;

const M3U_TEXT: &str = "#EXTM3U\n\
#EXTINF:-1 tvg-id=\"news1\" group-title=\"News\",News One\nhttp://127.0.0.1:9/live/news1.ts\n\
#EXTINF:-1 tvg-id=\"sport1\" group-title=\"Sports\",Sport One\nhttp://127.0.0.1:9/live/sport1.ts\n";

const PORTAL: &str = "http://127.0.0.1:9/stalker/portal.php";
const MAC: &str = "00:1A:79:00:00:01";
const STALKER_PASSWORD: &str = "stalker-pass-3f9c";
const STALKER_SIG1: &str = "stalker-signature-one-a71e";
const STALKER_SIG2: &str = "stalker-signature-two-c08d";
/// Manifest keys of the three Stalker secrets.
const STALKER_SECRET_KEYS: [&str; 3] = ["password", "stalkerSignature1", "stalkerSignature2"];

// ---------------------------------------------------------------------------
// App and stand-in importers
// ---------------------------------------------------------------------------

/// Writes a small fixed catalog for an Xtream or Stalker source: live
/// channels 1-3, movie 201 and series 301.
struct StandIn(SourceKind);

fn write_catalog(c: &Connection, sid: &str) -> rusqlite::Result<()> {
    for (ct, cat) in [("live", "1"), ("movie", "10"), ("series", "20")] {
        c.execute(
            "INSERT OR REPLACE INTO categories(source_id, content_type, category_id, name, position)
             VALUES (?1, ?2, ?3, ?4, 0)",
            params![sid, ct, cat, format!("{ct} {cat}")],
        )?;
    }
    for (ct, id, cat) in [
        ("live", "1", "1"),
        ("live", "2", "1"),
        ("live", "3", "1"),
        ("movie", "201", "10"),
        ("series", "301", "20"),
    ] {
        c.execute(
            "INSERT OR REPLACE INTO items(source_id, content_type, item_id, category_id, title, position)
             VALUES (?1, ?2, ?3, ?4, ?5, 0)",
            params![sid, ct, id, cat, format!("{ct} {id}")],
        )?;
    }
    Ok(())
}

#[async_trait::async_trait]
impl Importer for StandIn {
    fn kind(&self) -> SourceKind {
        self.0
    }
    async fn import(&self, state: Arc<AppState>, source: &Source) -> CoreResult<ImportSummary> {
        let sid = source.id.clone();
        state.db_call(move |c| Ok(write_catalog(c, &sid)?)).await?;
        Ok(ImportSummary {
            channels: 3,
            movies: 1,
            series: 1,
            unchanged: false,
        })
    }
}

struct App {
    _dir: tempfile::TempDir,
    state: Arc<AppState>,
    router: RpcRouter,
    events: Receiver<AppEvent>,
}

async fn app(is_desktop: bool) -> App {
    let dir = tempfile::tempdir().unwrap();
    let (sink, events) = BroadcastSink::channel(4096);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), is_desktop)
        .await
        .unwrap();
    iptv_core::m3u::init(state.clone()).await.unwrap();
    register_importer(&state, Arc::new(StandIn(SourceKind::Xtream)));
    register_importer(&state, Arc::new(StandIn(SourceKind::Stalker)));
    App {
        _dir: dir,
        state,
        router: build_router(),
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

    /// `backup.export` without a path: the manifest text.
    async fn export(&self, args: Value) -> String {
        let out = self.call("backup.export", args).await;
        out["json"].as_str().unwrap().to_string()
    }

    async fn import(&self, json: &str, mode: &str) -> Value {
        self.call("backup.import", json!({ "json": json, "mode": mode }))
            .await
    }

    /// `watchlist.changed` events received since the last call.
    fn watchlist_events(&mut self) -> usize {
        let mut n = 0;
        while let Ok(e) = self.events.try_recv() {
            if e.kind == iptv_core::watchlist::CHANGED_EVENT {
                n += 1;
            }
        }
        n
    }

    async fn query<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    ) -> T {
        self.state.db_call(move |c| Ok(f(c)?)).await.unwrap()
    }
}

/// Inserts a Stalker source holding a password and both signatures.
async fn add_stalker_with_secrets(a: &App, id: &str) {
    let id = id.to_string();
    let cfg = json!({
        "portalUrl": PORTAL,
        "macAddress": MAC,
        "username": "viewer",
        "password": STALKER_PASSWORD,
        "signature1": STALKER_SIG1,
        "signature2": STALKER_SIG2,
    })
    .to_string();
    a.query(move |c| {
        c.execute(
            "INSERT INTO sources (id, kind, name, config_json) VALUES (?1, 'stalker', 'Portal', ?2)",
            params![id, cfg],
        )
    })
    .await;
}

fn manifest(playlists: Vec<Value>) -> String {
    json!({
        "kind": "iptvnator-playlist-backup",
        "version": 1,
        "exportedAt": "2026-10-01T12:00:00.000Z",
        "includeSecrets": true,
        "settings": { "epgUrls": [] },
        "playlists": playlists
    })
    .to_string()
}

/// One m3u playlist with its text embedded, plus `user_state`.
fn m3u_entry(user_state: Value) -> Value {
    json!({
        "portalType": "m3u",
        "exportedId": "m3u-one",
        "title": "Inline M3U",
        "autoRefresh": false,
        "position": 0,
        "source": { "kind": "text", "rawM3u": M3U_TEXT },
        "userState": user_state
    })
}

// ---------------------------------------------------------------------------
// Stalker secrets
// ---------------------------------------------------------------------------

/// A backup is often stored in the cloud or sent to someone. Without the
/// "include secrets" choice it must not carry the Stalker portal password or
/// either signature; with it, they are exported and restored on import.
#[tokio::test]
async fn stalker_secrets_are_exported_only_when_asked_for() {
    let a = app(false).await;
    add_stalker_with_secrets(&a, "st-one").await;

    for args in [json!({}), json!({ "includeSecrets": false })] {
        let text = a.export(args.clone()).await;
        for secret in [STALKER_PASSWORD, STALKER_SIG1, STALKER_SIG2] {
            assert!(
                !text.contains(secret),
                "export {args} leaks a Stalker secret"
            );
        }
        let m: Value = serde_json::from_str(&text).unwrap();
        let conn = &m["playlists"][0]["connection"];
        assert_eq!(conn["portalUrl"], PORTAL, "{args}: the Stalker entry");
        for key in STALKER_SECRET_KEYS {
            assert!(conn.get(key).is_none(), "export {args} has {key}");
        }
    }

    let text = a.export(json!({ "includeSecrets": true })).await;
    let m: Value = serde_json::from_str(&text).unwrap();
    let conn = &m["playlists"][0]["connection"];
    assert_eq!(conn["password"], STALKER_PASSWORD);
    assert_eq!(conn["stalkerSignature1"], STALKER_SIG1);
    assert_eq!(conn["stalkerSignature2"], STALKER_SIG2);

    // Round trip: the secrets come back on the restored source.
    let b = app(false).await;
    let report = b.import(&text, "merge").await;
    assert_eq!(report["imported"], 1, "{report}");
    let cfg: Value = b
        .query(|c| {
            c.query_row(
                "SELECT config_json FROM sources WHERE kind = 'stalker'",
                [],
                |r| r.get::<_, String>(0),
            )
        })
        .await
        .parse()
        .unwrap();
    assert_eq!(cfg["password"], STALKER_PASSWORD, "{cfg}");
    assert_eq!(cfg["signature1"], STALKER_SIG1, "{cfg}");
    assert_eq!(cfg["signature2"], STALKER_SIG2, "{cfg}");
}

// ---------------------------------------------------------------------------
// Unknown fields
// ---------------------------------------------------------------------------

/// Today's UTC date, `YYYY-MM-DD` (watch log rows must be recent to stay).
fn today() -> String {
    iptv_core::stats::fmt_day(iptv_core::stats::utc_today())
}

/// A v1 manifest with an m3u, an Xtream and a Stalker playlist, IPTVnator's
/// user state and every Tsrust extension (catch-up override, parental
/// options and locks, channel edits, recording rules, EPG mappings and
/// shifts, playback positions, hidden categories, My List, watch log,
/// custom lists).
fn rich_manifest() -> Value {
    let day = today();
    json!({
        "kind": "iptvnator-playlist-backup",
        "version": 1,
        "exportedAt": "2026-10-01T12:00:00.000Z",
        "includeSecrets": true,
        "settings": {
            "epgUrls": ["http://127.0.0.1:9/epg/guide.xml"],
            "theme": "dark",
            "tsrustParental": { "mode": "ask", "autoAdult": false, "unlockMinutes": 30 }
        },
        "playlists": [
            {
                "portalType": "m3u",
                "exportedId": "m3u-one",
                "title": "Inline M3U",
                "autoRefresh": false,
                "position": 0,
                "source": {
                    "kind": "text",
                    "rawM3u": M3U_TEXT,
                    "userAgent": "Backup/1",
                    "catchupOverride": { "type": "shift", "days": 3 }
                },
                "userState": {
                    "favorites": ["http://127.0.0.1:9/live/sport1.ts"],
                    "recentlyViewed": [
                        { "source": "m3u", "id": "x", "url": "http://127.0.0.1:9/live/news1.ts", "title": "News One", "category_id": "live", "added_at": "2026-09-30T10:00:00.000Z" }
                    ],
                    "hiddenGroupTitles": ["Sports"]
                }
            },
            {
                "portalType": "xtream",
                "exportedId": "xt-one",
                "title": "Inline Xtream",
                "autoRefresh": true,
                "position": 1,
                "connection": { "serverUrl": "http://127.0.0.1:9/xtream", "username": "demo", "password": "secret" },
                "userState": {
                    "hiddenCategories": [ { "categoryType": "movies", "xtreamId": 10 } ],
                    "favorites": [
                        { "contentType": "live", "xtreamId": 2, "addedAt": "2026-09-02T00:00:00.000Z", "position": 0 },
                        { "contentType": "movie", "xtreamId": 201, "addedAt": "2026-09-01T00:00:00.000Z", "position": 1 }
                    ],
                    "recentlyViewed": [
                        { "contentType": "live", "xtreamId": 1, "viewedAt": "2026-09-05T00:00:00.000Z" }
                    ],
                    "playbackPositions": [
                        { "contentXtreamId": 201, "contentType": "vod", "positionSeconds": 600, "durationSeconds": 6000, "playlistId": "xt-one", "updatedAt": "2026-09-07T00:00:00.000Z" }
                    ],
                    "tsrustWatchlist": [
                        { "sourceId": "xt-one", "contentType": "series", "itemId": "301", "title": "series 301", "addedAt": "2026-09-03T00:00:00.000Z", "position": 0 }
                    ],
                    "tsrustWatchLog": [
                        { "day": day, "contentType": "live", "itemId": "1", "title": "live 1", "seconds": 120, "lastAt": "2026-09-05T00:00:00.000Z" }
                    ],
                    "tsrustChannelEdits": [
                        { "contentType": "live", "itemId": "2", "hidden": true, "name": "Two Renamed", "originalName": "live 2", "updatedAt": "2026-09-04T00:00:00.000Z" }
                    ],
                    "tsrustRecordingRules": [
                        { "contentType": "live", "itemId": "1", "channelName": "live 1", "title": "Evening News", "enabled": true, "createdAt": "2026-09-04T00:00:00Z" }
                    ],
                    "tsrustParentalLocks": [
                        { "contentType": "movie", "kind": "category", "targetId": "10", "name": "movie 10", "createdAt": "2026-09-04T00:00:00Z" }
                    ],
                    "tsrustEpgMappings": [
                        { "contentType": "live", "itemId": "1", "epgChannelId": "news.one" }
                    ],
                    "tsrustEpgShifts": [
                        { "contentType": "live", "itemId": "3", "shiftMinutes": 60 }
                    ]
                }
            },
            {
                "portalType": "stalker",
                "exportedId": "st-one",
                "title": "Inline Stalker",
                "autoRefresh": false,
                "position": 2,
                "connection": { "portalUrl": PORTAL, "macAddress": MAC, "isFullStalkerPortal": false, "password": STALKER_PASSWORD },
                "userState": {
                    "favorites": [ { "id": "1", "name": "live 1", "category_id": "itv", "cmd": "ffmpeg http://127.0.0.1:9/s1" } ],
                    "recentlyViewed": [ { "id": "201", "name": "movie 201", "category_id": "vod", "added_at": 1790000000000i64 } ],
                    "tsrustPlaybackPositions": [
                        { "contentType": "movie", "itemId": "201", "positionSeconds": 300, "durationSeconds": 5400, "updatedAt": "2026-09-06T00:00:00.000Z" }
                    ],
                    "tsrustHiddenCategories": [ { "contentType": "series", "categoryId": "20" } ]
                }
            }
        ],
        "tsrustCustomLists": [
            {
                "id": "list-one",
                "name": "Evening",
                "position": 0,
                "onDashboard": true,
                "createdAt": "2026-09-01T00:00:00.000Z",
                "items": [
                    { "sourceExportedId": "xt-one", "contentType": "live", "itemId": "3", "title": "live 3", "position": 0, "addedAt": "2026-09-01T00:00:00.000Z" }
                ]
            }
        ]
    })
}

/// Adds an unknown field to every object in `v`, at every depth.
fn add_unknown_fields(v: &mut Value) {
    match v {
        Value::Object(map) => {
            for child in map.values_mut() {
                add_unknown_fields(child);
            }
            map.insert(
                "zzFutureField".into(),
                json!({ "note": "written by a newer app", "list": [1, "two", null] }),
            );
        }
        Value::Array(items) => items.iter_mut().for_each(add_unknown_fields),
        _ => {}
    }
}

/// A Stalker favorite or history item is the portal's own item object, which
/// the app keeps verbatim as `snapshot_json.portalItem` (playback reads its
/// `cmd`), so an unknown field there is carried on purpose. This drops it
/// from that one object; everything else in the snapshot is compared as is.
fn without_portal_extra(snapshot: rusqlite::types::Value) -> rusqlite::types::Value {
    let rusqlite::types::Value::Text(text) = &snapshot else {
        return snapshot;
    };
    let Ok(mut v) = serde_json::from_str::<Value>(text) else {
        return snapshot;
    };
    match v.get_mut("portalItem").and_then(Value::as_object_mut) {
        Some(item) => {
            item.remove("zzFutureField");
            rusqlite::types::Value::Text(v.to_string())
        }
        None => snapshot,
    }
}

/// Every row of `table` (sorted), without its timestamp columns (`*_at`),
/// which hold the import time where the backup has none, and without the
/// random `id` a restored recording rule gets.
fn rows(c: &Connection, table: &str) -> Vec<String> {
    let mut stmt = c.prepare(&format!("SELECT * FROM {table}")).unwrap();
    let names: Vec<String> = stmt.column_names().into_iter().map(String::from).collect();
    let mut out: Vec<String> = stmt
        .query_map([], |r| {
            let mut row = Vec::new();
            for (i, name) in names.iter().enumerate() {
                if name.ends_with("_at") || (table == "recording_rules" && name == "id") {
                    continue;
                }
                let mut v: rusqlite::types::Value = r.get(i)?;
                if name == "snapshot_json" && matches!(table, "favorites" | "recent") {
                    v = without_portal_extra(v);
                }
                row.push(format!("{name}={v:?}"));
            }
            Ok(row.join(" "))
        })
        .unwrap()
        .map(Result::unwrap)
        .collect();
    out.sort();
    out
}

/// The user data a backup restores, table by table.
const RESTORED_TABLES: [&str; 16] = [
    "sources",
    "categories",
    "favorites",
    "recent",
    "playback_positions",
    "watchlist",
    "watch_log",
    "custom_lists",
    "custom_list_items",
    "settings",
    "channel_edits",
    "recording_rules",
    "parental_locks",
    "parental_config",
    "epg_channel_map",
    "epg_channel_shift",
];

async fn restored_state(a: &App) -> Vec<(String, Vec<String>)> {
    a.query(|c| {
        Ok(RESTORED_TABLES
            .iter()
            .map(|t| (t.to_string(), rows(c, t)))
            .collect())
    })
    .await
}

/// Backups written by a newer Tsrust IPTV or by IPTVnator carry fields this
/// version does not know. They must be ignored: the import reports the same
/// result and restores the same data as for the file without them, so
/// nobody loses a restore to a field added later.
#[tokio::test]
async fn unknown_fields_anywhere_in_a_backup_are_ignored() {
    let plain = rich_manifest();
    let mut decorated = plain.clone();
    add_unknown_fields(&mut decorated);
    // The decoration reached the places a reader is most likely to be
    // strict: every typed row and every object the import reads by field.
    let (m3u, xt, st) = (
        &decorated["playlists"][0],
        &decorated["playlists"][1],
        &decorated["playlists"][2],
    );
    for (what, v) in [
        ("top level", &decorated),
        ("settings", &decorated["settings"]),
        ("parental options", &decorated["settings"]["tsrustParental"]),
        ("m3u source", &m3u["source"]),
        ("catch-up override", &m3u["source"]["catchupOverride"]),
        ("m3u history", &m3u["userState"]["recentlyViewed"][0]),
        ("xtream entry", xt),
        ("xtream connection", &xt["connection"]),
        ("xtream hidden", &xt["userState"]["hiddenCategories"][0]),
        ("xtream favorite", &xt["userState"]["favorites"][0]),
        ("xtream position", &xt["userState"]["playbackPositions"][0]),
        ("My List row", &xt["userState"]["tsrustWatchlist"][0]),
        ("watch log row", &xt["userState"]["tsrustWatchLog"][0]),
        ("channel edit", &xt["userState"]["tsrustChannelEdits"][0]),
        (
            "recording rule",
            &xt["userState"]["tsrustRecordingRules"][0],
        ),
        ("parental lock", &xt["userState"]["tsrustParentalLocks"][0]),
        ("EPG mapping", &xt["userState"]["tsrustEpgMappings"][0]),
        ("EPG shift", &xt["userState"]["tsrustEpgShifts"][0]),
        ("stalker connection", &st["connection"]),
        ("stalker user state", &st["userState"]),
        ("stalker favorite", &st["userState"]["favorites"][0]),
        ("stalker history", &st["userState"]["recentlyViewed"][0]),
        (
            "position extension",
            &st["userState"]["tsrustPlaybackPositions"][0],
        ),
        (
            "hidden category extension",
            &st["userState"]["tsrustHiddenCategories"][0],
        ),
        ("custom list", &decorated["tsrustCustomLists"][0]),
        (
            "custom list item",
            &decorated["tsrustCustomLists"][0]["items"][0],
        ),
    ] {
        assert!(v["zzFutureField"].is_object(), "{what} is not decorated");
    }

    let a = app(false).await;
    let b = app(false).await;
    let report_plain = a.import(&plain.to_string(), "merge").await;
    let report_decorated = b.import(&decorated.to_string(), "merge").await;
    assert_eq!(report_plain["imported"], 3, "{report_plain}");
    assert_eq!(report_plain["warnings"], json!([]), "{report_plain}");
    assert_eq!(report_decorated, report_plain);

    let state_plain = restored_state(&a).await;
    // Not vacuous: every restored table got rows (settings and parental
    // options have their one row each), and the options and the catch-up
    // override are the backup's, not the defaults.
    for (table, rows) in &state_plain {
        assert!(!rows.is_empty(), "the plain import restored no {table}");
    }
    let (parental, catchup, stalker_rows) = a
        .query(|c| {
            let p: (String, bool, i64) = c.query_row(
                "SELECT mode, auto_adult, unlock_minutes FROM parental_config WHERE id = 1",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?;
            let cfg: String = c.query_row(
                "SELECT config_json FROM sources WHERE kind = 'm3u'",
                [],
                |r| r.get(0),
            )?;
            // The Stalker position and hidden category extensions (the
            // tables also hold Xtream rows).
            let st: (i64, i64) = c.query_row(
                "SELECT
                   (SELECT COUNT(*) FROM playback_positions
                     WHERE source_id = 'st-one' AND item_id = '201' AND position_seconds = 300),
                   (SELECT COUNT(*) FROM categories
                     WHERE source_id = 'st-one' AND category_id = '20' AND hidden = 1)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            Ok((p, cfg, st))
        })
        .await;
    assert_eq!(parental, ("ask".to_string(), false, 30));
    assert!(catchup.contains("\"shift\""), "{catchup}");
    assert_eq!(stalker_rows, (1, 1), "Stalker position, hidden category");
    assert_eq!(restored_state(&b).await, state_plain);
}

// ---------------------------------------------------------------------------
// Remote pairing
// ---------------------------------------------------------------------------

/// A paired phone controls playback through a session token whose hash is
/// stored in `app_state` with the device's record (id, name, pairing time).
/// No part of that record may reach a backup (even one with secrets) or
/// `settings.get`, or a copied backup would carry the pairing to another
/// install.
#[tokio::test]
async fn remote_pairing_never_reaches_a_backup_or_settings() {
    let a = app(true).await;
    add_stalker_with_secrets(&a, "st-one").await;

    let mut sessions = pairing::Sessions::default();
    // A pairing time nothing else in the app carries, so finding it in an
    // output can only mean the device record leaked.
    let paired_at = chrono::DateTime::parse_from_rfc3339("2019-03-04T05:06:07Z")
        .unwrap()
        .with_timezone(&chrono::Utc);
    let token = sessions.add(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1",
        paired_at,
        std::time::Instant::now(),
    );
    let hash = pairing::hash_token(&token);
    let stored = sessions.to_json();
    assert!(stored.contains(&hash));
    a.query(move |c| {
        c.execute(
            "INSERT INTO app_state(key, value) VALUES (?1, ?2)",
            params![pairing::DEVICES_KEY, stored],
        )
    })
    .await;
    // The remote reads this record: the device really is paired. Its id and
    // pairing time are part of the record too.
    let devices = remote::devices(&a.state).await.unwrap();
    assert_eq!(devices.len(), 1);
    let device_id = devices[0].id.clone();
    let device_paired_at = devices[0].paired_at.clone();
    assert!(!device_id.is_empty());
    assert!(
        device_paired_at.starts_with("2019-03-04T05:06:07"),
        "{device_paired_at}"
    );

    let backup = a.export(json!({ "includeSecrets": true })).await;
    assert!(backup.contains(STALKER_PASSWORD), "a backup with secrets");
    let settings = a.call("settings.get", json!({})).await.to_string();
    for (what, text) in [("backup", &backup), ("settings.get", &settings)] {
        for needle in [
            pairing::DEVICES_KEY,
            "tokenHash",
            &hash,
            &token,
            &device_id,
            &device_paired_at,
        ] {
            assert!(
                !text.contains(needle),
                "{what} carries remote pairing data ({needle})"
            );
        }
    }
}

// ---------------------------------------------------------------------------
// watchlist.changed
// ---------------------------------------------------------------------------

async fn my_list_len(a: &App) -> i64 {
    a.query(|c| c.query_row("SELECT COUNT(*) FROM watchlist", [], |r| r.get(0)))
        .await
}

/// My List is open in other windows and on the dashboard; they refresh on
/// `watchlist.changed`. An import that applied a My List row must send it,
/// and a replace import must send it even with no rows, because it empties
/// My List. An import that changed nothing in My List sends none.
#[tokio::test]
async fn backup_import_announces_my_list_changes() {
    let mut a = app(false).await;
    let row = |ct: &str, id: &str| json!({ "sourceId": "m3u-one", "contentType": ct, "itemId": id, "title": "Film", "addedAt": "2026-09-03T00:00:00.000Z", "position": 0 });

    // Merge without My List rows: no event.
    a.import(&manifest(vec![m3u_entry(json!({}))]), "merge")
        .await;
    assert_eq!(a.watchlist_events(), 0, "merge without My List rows");

    // Merge whose only row cannot be stored (My List holds no live
    // channels): nothing applied, no event.
    a.import(
        &manifest(vec![m3u_entry(
            json!({ "tsrustWatchlist": [row("live", "1")] }),
        )]),
        "merge",
    )
    .await;
    assert_eq!(my_list_len(&a).await, 0);
    assert_eq!(a.watchlist_events(), 0, "merge with nothing applied");

    // Merge that adds a row: one event.
    a.import(
        &manifest(vec![m3u_entry(
            json!({ "tsrustWatchlist": [row("movie", "film-1")] }),
        )]),
        "merge",
    )
    .await;
    assert_eq!(my_list_len(&a).await, 1);
    assert_eq!(a.watchlist_events(), 1, "merge that added a My List row");

    // Replace without My List rows: My List is emptied, one event.
    let report = a
        .import(&manifest(vec![m3u_entry(json!({}))]), "replace")
        .await;
    assert_eq!(report["imported"], 1, "{report}");
    assert_eq!(my_list_len(&a).await, 0);
    assert_eq!(a.watchlist_events(), 1, "replace without My List rows");
}
