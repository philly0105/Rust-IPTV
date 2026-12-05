//! The rows each importer writes are pinned to its mapping version.
//!
//! Every importer hashes a version into the fingerprint it stores per source:
//! `m3u::importer::IMPORT_VERSION`, `stalker::sync::SYNC_VERSION` and
//! `xtream::sync::SYNC_VERSION`. A refresh skips an unchanged playlist or
//! panel answer unless that version moved, so a change to the rows an import
//! writes reaches existing sources only with a version bump.
//!
//! Each test adds a source through `sources::add` from a fixed fixture: a
//! pasted playlist, or a local Stalker portal or Xtream panel serving fixed
//! answers, so the whole import or sync runs. It dumps the rows written to
//! the database, hashes them and compares the pair (version, hash) with a
//! pinned pair. When a change moves the hash, bump the version next to the
//! mapping code and pin the new pair. A change that only adds a schema
//! column the import does not fill can keep the version and update the hash.

use axum::extract::State;
use axum::http::header::{AUTHORIZATION, CONTENT_TYPE};
use axum::http::HeaderMap;
use axum::response::{IntoResponse, Response};
use axum::routing::any;
use axum::Json;
use iptv_core::model::{M3uOrigin, SourceKind};
use iptv_core::sources::{AddSourceArgs, M3uAddInput};
use iptv_core::{AppState, NoopSink};
use iptv_mock::Params;
use rusqlite::types::ValueRef;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::Arc;

/// (M3U `IMPORT_VERSION`, hash of the rows an import of [`PLAYLIST`] writes).
const M3U_PIN: (u32, &str) = (
    4,
    "38d2c7ec3e5d3a83ce9db73a409c3fc3629984df901d249fa293e636bcac003b",
);
/// (Stalker `SYNC_VERSION`, hash of the rows a sync of the fixture portal writes).
const STALKER_PIN: (u32, &str) = (
    1,
    "de565ba3b7debd2af082b04394ba60630c697d0332adab3bf50a398d739df0ab",
);
/// (Xtream `SYNC_VERSION`, hash of the rows a sync of the fixture panel writes).
const XTREAM_PIN: (u32, &str) = (
    1,
    "648b56922b513728d0ba5ccb7179f141e2e506ef9573e7b7c62ce6b2d91a910a",
);

fn sha(text: &str) -> String {
    hex::encode(Sha256::digest(text.as_bytes()))
}

/// Asserts the (version, hash of `rows`) pair equals `pin`.
fn check_pin(version_name: &str, version: u32, rows: &str, pin: (u32, &str)) {
    let hash = sha(rows);
    assert!(
        (version, hash.as_str()) == pin,
        "the rows changed: {version_name} = {version}, rows hash {hash}, pinned {pin:?}.\n\
         Refreshes skip unchanged sources unless {version_name} moves, so a change to these \
         rows needs {version_name} bumped to reach existing catalogs. Bump it, then pin \
         (new version, \"{hash}\").\nRows:\n{rows}"
    );
}

// ---------------------------------------------------------------------------
// M3U
// ---------------------------------------------------------------------------

/// Live channels with tvg tags, catch-up (days given as `catchup-days` and
/// as `timeshift`) and per-channel headers, an exact duplicate, radio, movies by path, container and group, series episodes,
/// non-English and quality-tagged titles, junk lines and mixed line endings.
const PLAYLIST: &str = concat!(
    "#EXTM3U url-tvg=\"http://epg.example/guide.xml.gz\" tvg-shift=\"1\"\r\n",
    "\r\n",
    "#EXTINF:-1 tvg-id=\"bbc1.uk\" tvg-name=\"BBC One HD\" tvg-logo=\"http://logo.example/bbc1.png\" tvg-chno=\"101\" group-title=\"UK | General\" catchup=\"default\" catchup-days=\"7\" catchup-source=\"?utc={utc}&lutc={lutc}\",BBC One HD\r\n",
    "#EXTVLCOPT:http-user-agent=Fixture/1.0\r\n",
    "#EXTVLCOPT:http-referrer=http://ref.example/\r\n",
    "http://live.example:8080/user/pass/1.ts\r\n",
    "#EXTINF:-1 tvg-id=\"tf1.fr\" tvg-logo=\"http://logo.example/tf1.png\" group-title=\"FR | Generaliste\",FR: TF1 FHD\n",
    "#KODIPROP:inputstream.adaptive.manifest_type=hls\n",
    "http://live.example:8080/user/pass/2.m3u8\n",
    "#EXTINF:-1 tvg-id=\"tf1.fr\" tvg-logo=\"http://logo.example/tf1.png\" group-title=\"FR | Generaliste\",FR: TF1 FHD\n",
    "http://live.example:8080/user/pass/2.m3u8\n",
    "#EXTINF:-1,No Group Channel\n",
    "#EXTGRP:Extgrp Group\n",
    "http://live.example:8080/user/pass/3.ts\n",
    "#EXTINF:-1 group-title=\"Sports\",Loop Channel 4K\n",
    "http://live.example/loop/4.mp4\n",
    "#EXTINF:-1 tvg-chno=\"abc\" group-title=\"UK | General\" timeshift=\"3\",ITV 1 HD\n",
    "#EXTVLCOPT:http-user-agent=Other/2\n",
    "http://live.example:8080/user/pass/5.ts\n",
    "#EXTINF:-1 tvg-id=\"itv2.uk\" group-title=\"UK | General\" catchup=\"default\" timeshift=\"3\",ITV 2\n",
    "http://live.example:8080/user/pass/6.ts\n",
    "#EXTINF:-1 radio=\"true\" tvg-logo=\"http://logo.example/r1.png\" group-title=\"Radio\",Radio One\n",
    "http://radio.example/stream/r1\n",
    "#EXTINF:-1 tvg-logo=\"http://img.example/heat.jpg\" group-title=\"VOD | Action\",Heat (1995)\n",
    "http://vod.example:8080/movie/user/pass/1001.mkv\n",
    "#EXTINF:-1 group-title=\"VOD | Action\",Ronin (1998) [MULTI-SUB]\n",
    "http://vod.example/files/ronin.mp4\n",
    "#EXTINF:-1 group-title=\"Classics\",Casablanca 1942\n",
    "http://vod.example/files/casablanca.avi\n",
    "#EXTINF:-1 group-title=\"DE | Filme\",Das Boot (1981)\n",
    "http://vod.example/movie/user/pass/1002.mp4?token=abc\n",
    "#EXTINF:-1 tvg-name=\"Dark\" tvg-logo=\"http://img.example/dark.jpg\" group-title=\"EN | Drama\",EN - Dark (2017) S01 E01\n",
    "http://vod.example:8080/series/user/pass/5001.mkv\n",
    "#EXTINF:-1 tvg-name=\"Dark\" group-title=\"EN | Drama\",EN - Dark (2017) S01 E02\n",
    "http://vod.example:8080/series/user/pass/5002.mkv\n",
    "junk line that is not a URL\n",
    "#EXTINF:-1 group-title=\"EN | Drama\",EN - Dark (2017) S02E01\n",
    "http://vod.example:8080/series/user/pass/5003.mkv\n",
    "#EXTINF:-1,Entry without a URL\n",
);

/// Appends every row `sql` selects for `id`, minus `source_id`.
fn dump(
    c: &rusqlite::Connection,
    out: &mut String,
    table: &str,
    sql: &str,
    id: &str,
) -> rusqlite::Result<()> {
    let mut stmt = c.prepare(sql)?;
    let names: Vec<String> = stmt.column_names().iter().map(|n| n.to_string()).collect();
    let mut rows = stmt.query([id])?;
    while let Some(row) = rows.next()? {
        out.push_str(table);
        for (i, name) in names.iter().enumerate() {
            if name == "source_id" {
                continue;
            }
            let value = match row.get_ref(i)? {
                ValueRef::Null => "null".to_string(),
                ValueRef::Integer(n) => n.to_string(),
                ValueRef::Real(f) => format!("{f:?}"),
                ValueRef::Text(t) => Value::from(String::from_utf8_lossy(t)).to_string(),
                ValueRef::Blob(b) => hex::encode(b),
            };
            write!(out, " {name}={value}").unwrap();
        }
        out.push('\n');
    }
    Ok(())
}

/// Adds a source from `args` to a fresh database (with the importers of
/// every kind), which imports it, and dumps the categories and items it
/// wrote, plus the guide settings when `epg` is set.
async fn import_rows(args: AddSourceArgs, epg: bool) -> String {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    iptv_core::m3u::init(state.clone()).await.unwrap();
    iptv_core::xtream::init(state.clone()).await.unwrap();
    iptv_core::stalker::init(state.clone()).await.unwrap();
    let source = iptv_core::sources::add(state.clone(), args)
        .await
        .map_err(|e| e.error)
        .expect("the fixture imports");
    let id = source.id;
    state
        .db_call(move |c| {
            let mut out = String::new();
            dump(
                c,
                &mut out,
                "category",
                "SELECT * FROM categories WHERE source_id = ?1 ORDER BY content_type, category_id",
                &id,
            )?;
            dump(
                c,
                &mut out,
                "item",
                "SELECT * FROM items WHERE source_id = ?1 ORDER BY content_type, item_id",
                &id,
            )?;
            if epg {
                dump(
                    c,
                    &mut out,
                    "source",
                    "SELECT epg_json FROM sources WHERE id = ?1",
                    &id,
                )?;
            }
            Ok(out)
        })
        .await
        .unwrap()
}

/// Imports [`PLAYLIST`] as pasted text and dumps the categories, items and
/// guide settings the import wrote.
async fn m3u_rows() -> String {
    let args = AddSourceArgs {
        kind: SourceKind::M3u,
        name: "Fixture".into(),
        auto_refresh: None,
        m3u: Some(M3uAddInput {
            origin: Some(M3uOrigin::Text),
            text: Some(PLAYLIST.into()),
            ..Default::default()
        }),
        xtream: None,
        stalker: None,
    };
    import_rows(args, true).await
}

#[tokio::test]
async fn m3u_import_rows_match_the_pin_for_import_version() {
    let rows = m3u_rows().await;
    assert!(
        rows.lines().filter(|l| l.starts_with("item ")).count() >= 10,
        "the fixture imported too few items:\n{rows}"
    );
    assert_eq!(rows, m3u_rows().await, "two imports of one playlist differ");
    check_pin(
        "m3u::importer::IMPORT_VERSION",
        iptv_core::m3u::importer::IMPORT_VERSION,
        &rows,
        M3U_PIN,
    );
}

// ---------------------------------------------------------------------------
// A local portal serving fixed answers
// ---------------------------------------------------------------------------

/// Server time the portal answers with.
const NOW: i64 = iptv_mock::catalog::EPOCH;

/// What stands for the local portal's address (its port changes per run)
/// in the dumped rows.
const BASE: &str = "{portal}";

fn param<'a>(params: &'a HashMap<String, String>, key: &str) -> &'a str {
    params.get(key).map_or("", String::as_str)
}

// ---------------------------------------------------------------------------
// Stalker
// ---------------------------------------------------------------------------

/// `itv.get_genres`: the "*" pseudo-genre, a padded title, a numeric id, a
/// duplicate id, an id without a title and a genre without an id.
fn stalker_genres() -> Value {
    json!([
        { "id": "*", "title": "All" },
        { "id": "1", "title": " News " },
        { "id": 2, "name": "Sports" },
        { "id": "1", "title": "Duplicate" },
        { "id": "3" },
        { "title": "No id" },
    ])
}

/// `itv.get_all_channels`: channels in a known genre (by string and by
/// number), in an unknown genre, in "*" and in none, a repeated id and an
/// entry without an id; archive flags, relative and odd logos.
fn stalker_channels() -> Value {
    json!([
        {
            "id": "1001", "name": "CNN", "number": "5", "tv_genre_id": "1",
            "logo": "/stalker_portal/misc/logos/320/1001.png", "xmltv_id": "cnn.us",
            "cmd": "ffrt http://localhost/ch/1001_", "use_http_tmp_link": "1",
            "use_load_balancing": 0, "tv_archive": 1, "tv_archive_duration": "48",
            "censored": "1"
        },
        { "id": 1002, "name": "", "number": 0, "tv_genre_id": 2, "logo": "//cdn.example/logo.png", "enable_tv_archive": "1" },
        { "id": "1003", "name": "Plain", "tv_genre_id": "9", "logo": "http://abs.example/logo.png", "tv_archive": "0", "use_http_tmp_link": null },
        { "id": "1004", "name": "Garbage archive", "logo": "0", "tv_archive": "1", "tv_archive_duration": 99999999 },
        { "id": "1005", "name": "All genres", "tv_genre_id": "*", "cmd": "http://live.example/1005" },
        { "id": "1001", "name": "CNN again", "tv_genre_id": "3" },
        { "name": "No id", "tv_genre_id": "1" },
    ])
}

/// `radio.get_ordered_list`: two stations, a repeated id and an entry
/// without an id.
fn stalker_radio() -> Vec<Value> {
    json!([
        { "id": "2001", "name": "Radio One", "cmd": "http://radio.example/1", "tv_archive": 1, "number": "7" },
        { "id": 2002, "name": "Radio Two", "cmd": "ffmpeg http://radio.example/2", "logo": "/misc/r2.png" },
        { "id": "2001", "name": "Radio One again", "cmd": "http://radio.example/1b" },
        { "name": "No id", "cmd": "http://radio.example/x" },
    ])
    .as_array()
    .unwrap()
    .clone()
}

/// A Stalker portal (the mock's handshake, token and MAC checks and its
/// other answers) serving the fixture's genres, channels and radio.
async fn stalker_portal(
    State(base): State<String>,
    headers: HeaderMap,
    Params(params): Params,
) -> Response {
    use iptv_mock::stalker::{extract_mac, handshake, page, respond, AUTH_FAILED, MAC, TOKEN};
    if param(&params, "action") == "handshake" {
        return Json(handshake(TOKEN, NOW)).into_response();
    }
    let bearer = headers
        .get(AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.trim().split_once(' '))
        .filter(|(scheme, _)| scheme.eq_ignore_ascii_case("bearer"))
        .map(|(_, token)| token.trim().to_string());
    let mac = extract_mac(&headers, &params);
    if bearer.as_deref() != Some(TOKEN) || !mac.eq_ignore_ascii_case(MAC) {
        return ([(CONTENT_TYPE, "text/html; charset=utf-8")], AUTH_FAILED).into_response();
    }
    let answer = match (param(&params, "type"), param(&params, "action")) {
        ("itv", "get_genres") => json!({ "js": stalker_genres() }),
        ("itv", "get_all_channels") => {
            let all = stalker_channels();
            let n = all.as_array().map_or(0, Vec::len);
            json!({ "js": { "total_items": n, "max_page_items": n, "selected_item": 0, "cur_page": 0, "data": all } })
        }
        ("radio", "get_ordered_list") => {
            let p = param(&params, "p").parse::<usize>().unwrap_or(1).max(1);
            page(stalker_radio(), p)
        }
        _ => respond(&params, &mac, &base, NOW),
    };
    Json(answer).into_response()
}

/// Adds a Stalker source on a local portal serving the fixture, which runs
/// a full sync, and dumps the rows it wrote.
async fn stalker_rows() -> String {
    let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", probe.local_addr().unwrap());
    let app = axum::Router::new()
        .route("/stalker/portal.php", any(stalker_portal))
        .with_state(base.clone());
    tokio::spawn(async move {
        let _ = axum::serve(probe, app).await;
    });
    let config = json!({
        "portalUrl": format!("{base}/stalker/portal.php"),
        "macAddress": iptv_mock::stalker::MAC,
        "isFullPortal": true,
    });
    let args = AddSourceArgs {
        kind: SourceKind::Stalker,
        name: "Fixture".into(),
        auto_refresh: None,
        m3u: None,
        xtream: None,
        stalker: Some(serde_json::from_value(config).unwrap()),
    };
    import_rows(args, false).await.replace(&base, BASE)
}

#[tokio::test]
async fn stalker_sync_rows_match_the_pin_for_sync_version() {
    let rows = stalker_rows().await;
    for want in ["content_type=\"radio\"", "category_id=\"uncategorized\""] {
        assert!(rows.contains(want), "no {want} row:\n{rows}");
    }
    assert_eq!(rows, stalker_rows().await, "two syncs of one portal differ");
    check_pin(
        "stalker::sync::SYNC_VERSION",
        iptv_core::stalker::sync::SYNC_VERSION,
        &rows,
        STALKER_PIN,
    );
}

// ---------------------------------------------------------------------------
// Xtream
// ---------------------------------------------------------------------------

/// `get_live_categories`: a live category, a duplicate id, an id without a
/// name, a name without an id, a padded name, and categories used only by
/// radio, by live and radio, and by nothing.
fn xtream_live_categories() -> Value {
    json!([
        { "category_id": "1", "category_name": "UK" },
        { "category_id": 1, "category_name": "Duplicate" },
        { "category_id": "2" },
        { "category_name": "No id" },
        { "category_id": 3, "category_name": "  Spaced  " },
        { "category_id": "4", "category_name": "Radio only" },
        { "category_id": "5", "category_name": "Live and radio" },
        { "category_id": "6", "category_name": "Empty" },
    ])
}

/// `get_live_streams`: live and radio streams (both radio stream types),
/// several categories, an unknown category, a repeated id, odd archive
/// values and icons, and an entry without an id.
fn xtream_live_streams() -> Value {
    json!([
        {
            "num": 1, "name": "BBC One HD", "stream_type": "live", "stream_id": 101,
            "stream_icon": "http://logo.example/bbc.png", "epg_channel_id": "bbc1.uk",
            "added": "1700000000", "category_id": "1", "custom_sid": "", "tv_archive": 1,
            "tv_archive_duration": "7", "is_adult": "0"
        },
        { "num": "2", "name": null, "stream_type": "radio_streams", "stream_id": "102", "stream_icon": "", "category_id": "9", "tv_archive": 0 },
        { "stream_id": 103, "category_ids": [2, 3], "tv_archive": "1", "stream_icon": "ftp://bad.example/x.png", "num": -4 },
        { "stream_id": 104, "name": "Huge archive", "tv_archive": true, "tv_archive_duration": 2147483647, "added": "not a date" },
        { "name": "No id" },
        { "num": 5, "name": "Jazz FM", "stream_type": "radio", "stream_id": 105, "category_id": "4" },
        { "num": 6, "name": "Talk Radio", "stream_type": "radio_streams", "stream_id": 106, "category_id": "5" },
        { "num": 7, "name": "Talk TV", "stream_type": "live", "stream_id": 107, "category_id": "5" },
        { "num": 8, "name": "BBC One again", "stream_type": "live", "stream_id": 101, "category_id": "3" },
    ])
}

fn xtream_vod_categories() -> Value {
    json!([
        { "category_id": "10", "category_name": "Action" },
        { "category_id": "11", "category_name": "Drama" },
    ])
}

/// `get_vod_streams`: full and sparse movies, titles with years, quality
/// tags and language prefixes (title base), odd ratings and containers.
fn xtream_vod_streams() -> Value {
    json!([
        {
            "num": 5, "name": "Heat (1995) [4K]", "stream_id": 201, "stream_icon": "http://img.example/heat.jpg",
            "rating": "8.3", "rating_5based": 4.2, "added": "1600000000", "category_id": "10",
            "container_extension": "mkv", "tmdb": "949", "genre": "Action, Crime / Drama",
            "plot": "A heist.", "year": "1995", "is_adult": 0
        },
        {
            "title": "EN - Alt title FHD", "stream_id": "202", "cover": "https://img.example/c.jpg",
            "rating": "N/A", "rating_5based": "3.5", "container_extension": ".MP4",
            "category_ids": ["11", "12"], "year": 1800, "tmdb_id": 0
        },
        { "stream_id": 203, "rating": 12.5, "stream_icon": "/relative.png", "container_extension": "exe" },
        { "name": "No id" },
    ])
}

fn xtream_series_categories() -> Value {
    json!([{ "category_id": "20", "category_name": "Series" }])
}

/// `get_series`: full and sparse series, backdrop lists and strings.
fn xtream_series() -> Value {
    json!([
        {
            "num": 1, "series_id": 301, "name": "Dark (2017)", "cover": "http://img.example/dark.jpg",
            "plot": "Time travel.", "genre": "Drama|Sci-Fi", "releaseDate": "2017-12-01",
            "last_modified": "1650000000", "rating": "8.7", "backdrop_path": ["http://img.example/b1.jpg"],
            "category_id": "20", "tmdb_id": 70523
        },
        {
            "series_id": "302", "title": "DE: Untitled show HD", "release_date": "2019-01-05",
            "backdrop_path": "http://img.example/b2.jpg", "rating_5based": 4, "year": "N/A",
            "tmdb": "123"
        },
        { "series_id": 303, "backdrop_path": ["/rel.jpg", "https://img.example/b3.jpg"], "year": 2005 },
        { "name": "No id" },
    ])
}

/// An Xtream panel (the mock's credential check and account answer)
/// serving the fixture's categories and lists.
async fn xtream_panel(State(base): State<String>, Params(params): Params) -> Response {
    use iptv_mock::xtream::{api, PASSWORD, USERNAME};
    let authed = param(&params, "username") == USERNAME && param(&params, "password") == PASSWORD;
    let list = match param(&params, "action") {
        _ if !authed => None,
        "get_live_categories" => Some(xtream_live_categories()),
        "get_live_streams" => Some(xtream_live_streams()),
        "get_vod_categories" => Some(xtream_vod_categories()),
        "get_vod_streams" => Some(xtream_vod_streams()),
        "get_series_categories" => Some(xtream_series_categories()),
        "get_series" => Some(xtream_series()),
        _ => None,
    };
    match list {
        Some(v) => Json(v).into_response(),
        None => {
            let (status, v) = api(&params, &base, NOW);
            (status, Json(v)).into_response()
        }
    }
}

/// Adds an Xtream source on a local panel serving the fixture, which runs
/// a full sync, and dumps the rows it wrote.
async fn xtream_rows() -> String {
    let probe = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", probe.local_addr().unwrap());
    let app = axum::Router::new()
        .route("/xtream/player_api.php", any(xtream_panel))
        .with_state(base.clone());
    tokio::spawn(async move {
        let _ = axum::serve(probe, app).await;
    });
    let config = json!({
        "serverUrl": format!("{base}/xtream"),
        "username": iptv_mock::xtream::USERNAME,
        "password": iptv_mock::xtream::PASSWORD,
    });
    let args = AddSourceArgs {
        kind: SourceKind::Xtream,
        name: "Fixture".into(),
        auto_refresh: None,
        m3u: None,
        xtream: Some(serde_json::from_value(config).unwrap()),
        stalker: None,
    };
    import_rows(args, false).await.replace(&base, BASE)
}

#[tokio::test]
async fn xtream_sync_rows_match_the_pin_for_sync_version() {
    let rows = xtream_rows().await;
    for want in [
        "content_type=\"radio\"",
        "content_type=\"movie\"",
        "content_type=\"series\"",
    ] {
        assert!(rows.contains(want), "no {want} row:\n{rows}");
    }
    assert_eq!(rows, xtream_rows().await, "two syncs of one panel differ");
    check_pin(
        "xtream::sync::SYNC_VERSION",
        iptv_core::xtream::sync::SYNC_VERSION,
        &rows,
        XTREAM_PIN,
    );
}
