//! What an import keeps and what the commands around it refuse:
//!
//! - An Xtream refresh where one content type fails because the panel is
//!   down, refuses the login, cannot be reached or times out stops the whole
//!   sync and writes nothing, even when an earlier type loaded and changed.
//! - A type whose list fails for any other reason keeps its previous rows.
//!   Unless the panel simply does not serve that list (404), `lastError`
//!   says the previous rows were kept.
//! - With parental hide mode on, an M3U series in a locked category gives
//!   neither its detail nor an episode's stream URL.
//! - `sources.add` and `sources.update` refuse an Xtream header value with a
//!   line break or another control character, and name the header.
//! - Renaming a channel does not change the quality the Live TV quality
//!   filter goes by: that is read from the provider's name.

#[path = "m3u_support.rs"]
mod support;

use axum::extract::{RawQuery, State};
use axum::http::{HeaderMap, StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use iptv_core::events::BroadcastSink;
use iptv_core::model::{ImportSummary, Source, SourceKind};
use iptv_core::rpc::build_router;
use iptv_core::sources::{self, Importer};
use iptv_core::{AppState, CoreError, CoreResult, RpcErrorCode};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;

// ---------------------------------------------------------------------------
// An Xtream panel (the mock portal) behind a proxy that can fail single calls
// ---------------------------------------------------------------------------

/// What the proxy does to the calls whose query holds every fragment.
#[derive(Default)]
struct Rules {
    /// Answer with this status and body instead of the portal's.
    fail: Vec<(&'static str, u16, &'static str)>,
    /// Drop the last element of the portal's JSON array answer.
    trim: Vec<&'static str>,
}

type Shared = Arc<Mutex<Rules>>;

/// A `fail` status that answers a head and then drops the connection instead
/// of sending the body: a network failure.
const CUT: u16 = 0;

fn has_param(q: &str, param: &str) -> bool {
    q.split('&').any(|p| p == param)
}

#[derive(Clone)]
struct Ctx {
    upstream: String,
    rules: Shared,
    http: reqwest::Client,
}

async fn forward(
    State(ctx): State<Ctx>,
    uri: Uri,
    RawQuery(q): RawQuery,
    headers: HeaderMap,
) -> Response {
    let q = q.unwrap_or_default();
    let (fail, trim) = {
        let rules = ctx.rules.lock();
        let fail = rules
            .fail
            .iter()
            .find(|(p, _, _)| has_param(&q, p))
            .map(|(_, s, b)| (*s, *b));
        (fail, rules.trim.iter().any(|p| has_param(&q, p)))
    };
    if let Some((status, body)) = fail {
        if status == CUT {
            let cut = futures::stream::iter([Err::<bytes::Bytes, _>(std::io::Error::other("cut"))]);
            return axum::body::Body::from_stream(cut).into_response();
        }
        return (StatusCode::from_u16(status).unwrap(), body).into_response();
    }
    let mut req = ctx
        .http
        .get(format!("{}{}?{}", ctx.upstream, uri.path(), q));
    for (k, v) in headers.iter() {
        if k != axum::http::header::HOST {
            req = req.header(k.as_str(), v.as_bytes());
        }
    }
    let Ok(resp) = req.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let status = StatusCode::from_u16(resp.status().as_u16()).unwrap();
    let mut body = resp.bytes().await.unwrap_or_default().to_vec();
    if trim {
        let mut v: Value = serde_json::from_slice(&body).unwrap();
        v.as_array_mut().expect("a JSON array to trim").pop();
        body = serde_json::to_vec(&v).unwrap();
    }
    (
        status,
        [(axum::http::header::CONTENT_TYPE, "application/json")],
        body,
    )
        .into_response()
}

struct Panel {
    _tmp: tempfile::TempDir,
    _mock: iptv_fixtures::MockHandle,
    state: Arc<AppState>,
    rules: Shared,
}

const XT: &str = "xt1";

/// A fresh state with source `xt1` pointing at the proxied mock panel.
async fn panel() -> Panel {
    let mock = iptv_fixtures::spawn_mock().await;
    let rules: Shared = Arc::default();
    let ctx = Ctx {
        upstream: mock.url(""),
        rules: rules.clone(),
        http: reqwest::Client::new(),
    };
    let app = axum::Router::new().fallback(forward).with_state(ctx);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(65_536);
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    iptv_core::xtream::init(state.clone()).await.unwrap();
    let cfg = json!({
        "serverUrl": format!("http://{addr}/xtream"),
        "username": "demo",
        "password": "secret",
    })
    .to_string();
    state
        .db_call(move |c| {
            c.execute(
                "INSERT INTO sources (id, kind, name, config_json) VALUES (?1, 'xtream', 'Mock', ?2)",
                rusqlite::params![XT, cfg],
            )?;
            Ok(())
        })
        .await
        .unwrap();
    Panel {
        _tmp: tmp,
        _mock: mock,
        state,
        rules,
    }
}

impl Panel {
    async fn refresh(&self) -> CoreResult<Source> {
        sources::refresh(self.state.clone(), XT).await
    }

    /// `(rows, rows still titled MARK)` of one content type.
    async fn rows(&self, ct: &'static str) -> (i64, i64) {
        self.state
            .db_call(move |c| {
                Ok(c.query_row(
                    "SELECT count(*), count(CASE WHEN title = 'MARK' THEN 1 END)
                     FROM items WHERE source_id = ?1 AND content_type = ?2",
                    [XT, ct],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?)
            })
            .await
            .unwrap()
    }

    /// Renames every row of one content type, so a rewrite of that type
    /// shows: it brings the panel's titles back.
    async fn mark(&self, ct: &'static str) {
        self.state
            .db_call(move |c| {
                c.execute(
                    "UPDATE items SET title = 'MARK' WHERE source_id = ?1 AND content_type = ?2",
                    [XT, ct],
                )?;
                Ok(())
            })
            .await
            .unwrap();
    }
}

/// What an expired panel sends instead of JSON.
const LOGIN_PAGE: &str = "<html><body>Please log in</body></html>";

const MOVIES_KEPT: &str = "Movies could not be loaded from the server, so the previous movies were kept. Refresh the source to try again.";

/// A good import, then a refresh where live and movies changed and load
/// fine, while series, which runs last, fails at `call` with `status`. The
/// refresh must stop with the `want` error and write nothing; returns what
/// went otherwise.
async fn abort_problem(call: &'static str, status: u16, want: &str) -> Option<String> {
    let p = panel().await;
    p.refresh().await.expect("first import");
    for ct in ["live", "movie", "series"] {
        p.mark(ct).await;
    }
    let rows = || async {
        (
            p.rows("live").await,
            p.rows("movie").await,
            p.rows("series").await,
        )
    };
    let before = rows().await;
    assert!(before.0 .0 > 0 && before.1 .0 > 0 && before.2 .0 > 0);
    {
        let mut rules = p.rules.lock();
        rules.trim.push("action=get_live_streams");
        rules.trim.push("action=get_vod_streams");
        rules.fail.push((call, status, "refused"));
    }
    let got = match p.refresh().await {
        Ok(_) => "no error",
        Err(CoreError::Auth(_)) => "Auth",
        Err(CoreError::Network(_)) => "Network",
        Err(CoreError::Server(_)) => "Server",
        Err(CoreError::Timeout(_)) => "Timeout",
        Err(_) => "another error",
    };
    let written = rows().await != before;
    (got != want || written)
        .then(|| format!("{call} failing with {want}: got {got}, rows written: {written}"))
}

#[tokio::test]
async fn an_auth_network_server_or_timeout_error_in_a_later_type_aborts_the_sync() {
    // The series list or its categories fail in each way that stops a sync:
    // a refused login (401), a dropped connection, a busy panel (503 on
    // every try) and a gateway timeout (504 on every try).
    let mut wrong = Vec::new();
    for call in ["action=get_series", "action=get_series_categories"] {
        for (status, want) in [
            (401, "Auth"),
            (CUT, "Network"),
            (503, "Server"),
            (504, "Timeout"),
        ] {
            wrong.extend(abort_problem(call, status, want).await);
        }
    }
    assert!(wrong.is_empty(), "{}", wrong.join("\n"));
}

#[tokio::test]
async fn a_list_that_fails_for_another_reason_keeps_its_rows_and_says_so_unless_it_is_not_served() {
    let p = panel().await;
    p.refresh().await.expect("first import");
    p.mark("movie").await;
    let movies = p.rows("movie").await;
    assert!(movies.0 > 0);

    // A login page instead of the movie list: the movies stay as they were
    // and lastError says why.
    p.rules
        .lock()
        .fail
        .push(("action=get_vod_streams", 200, LOGIN_PAGE));
    let source = p.refresh().await.expect("the sync goes on without movies");
    assert_eq!(p.rows("movie").await, movies, "previous movies kept");
    assert_eq!(source.last_error.as_deref(), Some(MOVIES_KEPT));
    assert!(source.last_error_code.is_some());

    // A panel that does not serve the movie list at all (404): the movies
    // stay, and that is normal, so there is no warning.
    {
        let mut rules = p.rules.lock();
        rules.fail.clear();
        rules.fail.push(("action=get_vod_streams", 404, "not here"));
    }
    let source = p.refresh().await.expect("the sync goes on without movies");
    assert_eq!(p.rows("movie").await, movies, "previous movies kept");
    assert_eq!(source.last_error, None);
}

// ---------------------------------------------------------------------------
// Parental hide mode and M3U series
// ---------------------------------------------------------------------------

const SERIES_PLAYLIST: &str = "#EXTM3U\n\
#EXTINF:-1 group-title=\"EN | Drama\",EN - Dark (2017) S01 E01\nhttp://h:8080/series/u/p/5001.mkv\n\
#EXTINF:-1 group-title=\"EN | Drama\",EN - Dark (2017) S01 E02\nhttp://h:8080/series/u/p/5002.mkv\n\
#EXTINF:-1 group-title=\"News\",BBC One\nhttp://h:8080/u/p/7.ts\n";

async fn call(state: &Arc<AppState>, cmd: &str, args: Value) -> Value {
    build_router()
        .dispatch(state.clone(), cmd, args)
        .await
        .unwrap_or_else(|e| panic!("{cmd} failed: {} {:?}", e.message, e.code))
}

async fn refused(state: &Arc<AppState>, cmd: &str, args: Value) -> iptv_core::RpcError {
    build_router()
        .dispatch(state.clone(), cmd, args)
        .await
        .expect_err(cmd)
}

#[tokio::test]
async fn hide_mode_refuses_the_detail_and_episode_url_of_a_locked_m3u_series() {
    let env = support::env().await;
    let st = env.state.clone();
    let src = support::add_text(&st, "Plus", SERIES_PLAYLIST).await;
    let page = call(&st, "catalog.series", json!({ "sourceId": src.id })).await;
    assert_eq!(page["total"], 1, "{page}");
    let series = page["items"][0].clone();
    let series_ref = series["ref"].clone();
    let detail = call(&st, "m3u.seriesDetail", json!({ "ref": series_ref })).await;
    let episode = detail["seasons"][0]["episodes"][0]["id"].clone();
    assert!(episode.is_string(), "{detail}");
    let url_args = json!({ "ref": series_ref, "episodeId": episode });
    call(&st, "m3u.streamUrl", url_args.clone()).await;

    // Lock the series' category, then set a PIN: hide mode (the default)
    // now hides it.
    let lock = json!({
        "target": {
            "sourceId": src.id,
            "contentType": "series",
            "kind": "category",
            "targetId": series["categoryId"],
            "name": "EN | Drama",
        },
        "locked": true,
    });
    call(&st, "parental.setLocked", lock).await;
    call(&st, "parental.setPin", json!({ "newPin": "2468" })).await;

    for (cmd, args) in [
        ("m3u.seriesDetail", json!({ "ref": series_ref })),
        ("m3u.streamUrl", url_args),
    ] {
        let err = refused(&st, cmd, args).await;
        assert_eq!(err.code, RpcErrorCode::NotFound, "{cmd}: {}", err.message);
        assert!(
            err.message.contains("locked by parental controls"),
            "{cmd}: {}",
            err.message
        );
    }
}

// ---------------------------------------------------------------------------
// Xtream header values
// ---------------------------------------------------------------------------

/// An Xtream importer that imports nothing, so `sources.add` can finish
/// without a panel.
struct NoopXtream;

#[async_trait::async_trait]
impl Importer for NoopXtream {
    fn kind(&self) -> SourceKind {
        SourceKind::Xtream
    }
    async fn import(&self, _state: Arc<AppState>, _source: &Source) -> CoreResult<ImportSummary> {
        Ok(ImportSummary::default())
    }
}

fn xtream(headers: Value) -> Value {
    json!({
        "serverUrl": "http://h:8080",
        "username": "u",
        "password": "p",
        "headers": headers,
    })
}

/// Values HTTP cannot carry: line breaks and ASCII control characters
/// inside the value (trailing ones are trimmed off before the check).
const BAD_VALUES: [&str; 6] = [
    "a\r\nb", "a\nb", "a\u{7}b", "a\u{0}b", "a\u{1b}b", "a\u{7f}b",
];

const HEADERS: [(&str, &str); 3] = [
    ("userAgent", "User-Agent"),
    ("referrer", "Referer"),
    ("origin", "Origin"),
];

#[tokio::test]
async fn sources_add_and_update_refuse_an_xtream_header_with_a_control_character() {
    let env = support::env().await;
    let st = env.state.clone();
    sources::register_importer(&st, Arc::new(NoopXtream));

    for (field, header) in HEADERS {
        for bad in BAD_VALUES {
            let args = json!({ "kind": "xtream", "xtream": xtream(json!({ field: bad })) });
            let err = refused(&st, "sources.add", args).await;
            assert_eq!(err.code, RpcErrorCode::Invalid, "{field} {bad:?}");
            assert!(
                err.message.contains(&format!("the {header} header")),
                "{field} {bad:?}: {}",
                err.message
            );
        }
    }
    assert!(sources::list(&st).await.unwrap().is_empty());

    let clean = json!({
        "userAgent": "VLC/3.0.20 LibVLC/3.0.20",
        "referrer": "http://h:8080/",
        "origin": "http://h:8080",
    });
    let added = call(
        &st,
        "sources.add",
        json!({ "kind": "xtream", "xtream": xtream(clean.clone()) }),
    )
    .await;
    let id = added["id"].as_str().expect("a source id").to_string();

    for (field, header) in HEADERS {
        for bad in BAD_VALUES {
            let mut headers = clean.clone();
            headers[field] = json!(bad);
            let args = json!({ "id": id, "patch": { "xtream": xtream(headers) } });
            let err = refused(&st, "sources.update", args).await;
            assert_eq!(err.code, RpcErrorCode::Invalid, "{field} {bad:?}");
            assert!(
                err.message.contains(&format!("the {header} header")),
                "{field} {bad:?}: {}",
                err.message
            );
        }
    }
    let kept = sources::get(&st, &id).await.unwrap().xtream.unwrap();
    assert_eq!(
        kept.headers.user_agent.as_deref(),
        Some("VLC/3.0.20 LibVLC/3.0.20")
    );

    let mut headers = clean;
    headers["userAgent"] = json!("Kodi/21.0");
    let args = json!({ "id": id, "patch": { "xtream": xtream(headers) } });
    call(&st, "sources.update", args).await;
    let updated = sources::get(&st, &id).await.unwrap().xtream.unwrap();
    assert_eq!(updated.headers.user_agent.as_deref(), Some("Kodi/21.0"));
}

// ---------------------------------------------------------------------------
// Renamed channels and the Live TV quality filter
// ---------------------------------------------------------------------------

#[tokio::test]
async fn renaming_a_channel_does_not_change_the_quality_the_live_filter_uses() {
    let env = support::env().await;
    let st = env.state.clone();
    let playlist = "#EXTM3U\n\
#EXTINF:-1 group-title=\"News\",BBC One SD\nhttp://h:8080/u/p/1.ts\n\
#EXTINF:-1 group-title=\"News\",Sky 4K\nhttp://h:8080/u/p/2.ts\n";
    let src = support::add_text(&st, "Live", playlist).await;
    let page = call(&st, "catalog.channels", json!({ "sourceId": src.id })).await;
    let ref_of = |name: &str| {
        page["items"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == name)
            .unwrap_or_else(|| panic!("no channel {name} in {page}"))["ref"]
            .clone()
    };
    let (bbc, sky) = (ref_of("BBC One SD"), ref_of("Sky 4K"));
    call(
        &st,
        "channels.rename",
        json!({ "ref": bbc, "name": "BBC One 4K" }),
    )
    .await;
    call(&st, "channels.rename", json!({ "ref": sky, "name": "Sky" })).await;
    // UHD only, untagged names hidden too: read from the new names, the
    // filter would keep "BBC One 4K" and drop "Sky".
    call(
        &st,
        "settings.update",
        json!({ "patch": { "liveMinQuality": "uhd", "liveHideUntagged": true } }),
    )
    .await;

    let page = call(&st, "catalog.channels", json!({ "sourceId": src.id })).await;
    let names: Vec<&str> = page["items"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|c| c["name"].as_str())
        .collect();
    assert_eq!(names, ["Sky"], "{page}");
}
