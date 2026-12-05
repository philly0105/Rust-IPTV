//! TMDB error contracts, against an in-test stub of TMDB v3.
//!
//! - An upstream failure (a rejected key, a 5xx that outlasts the retries)
//!   reaches the caller as an `RpcError`, never as `null` or `[]`: the UI
//!   must be able to tell "TMDB has nothing" from "TMDB is broken".
//! - A failed fetch is never cached, in memory or in SQLite: the next call
//!   asks TMDB again, so a fixed key or a recovered server works at once.
//!
//! Scope: every lookup command (`tmdb.movie` and `tmdb.tv` by title and by
//! id, `tmdb.season`, `tmdb.person`, `tmdb.trending`, `tmdb.similar`) on its
//! direct path. When a provider id's details contradict the title, the
//! fallback search is best-effort and its failure shows nothing; that path is
//! not covered here.

use axum::extract::State;
use axum::http::{StatusCode, Uri};
use axum::response::{IntoResponse, Response};
use iptv_core::model::TmdbSettings;
use iptv_core::rpc::RpcRouter;
use iptv_core::tmdb::Tmdb;
use iptv_core::{AppState, NoopSink, RpcError, RpcErrorCode};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;

// ---- stub -------------------------------------------------------------------

#[derive(Default)]
struct Stub {
    hits: Mutex<Vec<String>>,
    routes: Mutex<HashMap<String, (u16, Value)>>,
}

impl Stub {
    fn route(&self, path: &str, status: u16, body: Value) {
        self.routes.lock().insert(path.to_string(), (status, body));
    }
    fn hits(&self, path: &str) -> usize {
        self.hits.lock().iter().filter(|p| *p == path).count()
    }
}

async fn handle(State(stub): State<Arc<Stub>>, uri: Uri) -> Response {
    let path = uri.path().to_string();
    stub.hits.lock().push(path.clone());
    let route = stub.routes.lock().get(&path).cloned();
    match route {
        Some((status, body)) => {
            (StatusCode::from_u16(status).unwrap(), axum::Json(body)).into_response()
        }
        None => (
            StatusCode::NOT_FOUND,
            axum::Json(json!({"status_code": 34})),
        )
            .into_response(),
    }
}

struct Env {
    _dir: tempfile::TempDir,
    state: Arc<AppState>,
    stub: Arc<Stub>,
    router: RpcRouter,
    tmdb: Arc<Tmdb>,
}

impl Env {
    async fn dispatch(&self, cmd: &str, args: Value) -> Result<Value, RpcError> {
        let r = self.router.dispatch(self.state.clone(), cmd, args).await;
        // Cache rows are written in the background.
        self.state.flush_background_writes().await;
        r
    }

    /// The error `cmd` must fail with; panics on a success (null or [] too).
    async fn error(&self, cmd: &str, args: Value) -> RpcError {
        match self.dispatch(cmd, args.clone()).await {
            Ok(v) => panic!("{cmd} {args}: an upstream failure came back as {v}"),
            Err(e) => e,
        }
    }

    fn cache_rows(&self) -> i64 {
        let conn = self.state.db.get().unwrap();
        conn.query_row("SELECT COUNT(*) FROM tmdb_cache", [], |r| r.get(0))
            .unwrap()
    }
}

async fn env() -> Env {
    let stub = Arc::new(Stub::default());
    let app = axum::Router::new()
        .fallback(handle)
        .with_state(stub.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    let tmdb = Tmdb::install(
        &state,
        Tmdb::new(state.http.clone(), format!("http://{addr}/3")),
    );
    state.settings.write().tmdb = TmdbSettings {
        enabled: true,
        api_key: Some("abc123".into()),
        language: None,
    };
    let mut router = RpcRouter::new();
    iptv_core::tmdb::rpc::register(&mut router);
    Env {
        _dir: dir,
        state,
        stub,
        router,
        tmdb,
    }
}

fn matrix_details() -> Value {
    json!({
        "id": 603,
        "title": "The Matrix",
        "original_title": "The Matrix",
        "original_language": "en",
        "release_date": "1999-03-31",
        "overview": "A hacker learns the truth.",
        "runtime": 136,
        "vote_average": 8.234,
        "vote_count": 25000,
        "poster_path": "/poster.jpg",
        "genres": [{"id": 28, "name": "Action"}],
        "credits": {
            "cast": [{"id": 6384, "name": "Keanu Reeves", "character": "Neo", "order": 0}],
            "crew": [{"id": 9339, "name": "Lana Wachowski", "job": "Director", "department": "Directing"}]
        },
        "videos": {"results": [
            {"key": "vKQi3bBA1y8", "site": "YouTube", "type": "Trailer", "official": true}
        ]},
        "similar": {"results": []},
        "external_ids": {"imdb_id": "tt0133093"}
    })
}

fn matrix_search() -> Value {
    json!({"page": 1, "results": [
        {"id": 999001, "title": "The Matrix Revisited", "release_date": "2001-01-01", "vote_count": 50},
        {"id": 603, "title": "The Matrix", "original_title": "The Matrix", "release_date": "1999-03-31", "vote_count": 25000, "popularity": 80.0}
    ]})
}

fn got_details() -> Value {
    json!({
        "id": 1399, "name": "Game of Thrones", "original_name": "Game of Thrones", "original_language": "en",
        "first_air_date": "2011-04-17", "overview": "Seven kingdoms.", "status": "Ended",
        "genres": [{"name": "Drama"}],
        "seasons": [{"season_number": 1, "name": "Season 1", "episode_count": 10}],
        "credits": {"cast": [], "crew": []},
        "videos": {"results": [{"key": "got-trailer", "site": "YouTube", "type": "Trailer", "official": true}]},
        "similar": {"results": []}
    })
}

fn got_season_one() -> Value {
    json!({
        "season_number": 1, "name": "Season 1", "overview": "Winter is coming.",
        "episodes": [{"episode_number": 1, "name": "Winter Is Coming", "overview": "Pilot.", "air_date": "2011-04-17", "runtime": 62}]
    })
}

fn person_287() -> Value {
    json!({
        "id": 287, "name": "Brad Pitt", "biography": "Actor.",
        "combined_credits": {"cast": [
            {"id": 550, "media_type": "movie", "title": "Fight Club", "release_date": "1999-10-15", "character": "Tyler Durden"}
        ], "crew": []}
    })
}

fn trending_week() -> Value {
    json!({"results": [
        {"id": 603, "media_type": "movie", "title": "The Matrix", "release_date": "1999-03-31"}
    ]})
}

/// Every TMDB lookup: the command, its args, and the stub path it fetches
/// first. `tmdb.similar` reads the details payload of its id.
fn lookups() -> Vec<(&'static str, Value, &'static str)> {
    vec![
        (
            "tmdb.movie",
            json!({ "title": "The Matrix" }),
            "/3/search/movie",
        ),
        ("tmdb.movie", json!({ "tmdbId": 603 }), "/3/movie/603"),
        (
            "tmdb.tv",
            json!({ "title": "Game of Thrones" }),
            "/3/search/tv",
        ),
        ("tmdb.tv", json!({ "tmdbId": 1399 }), "/3/tv/1399"),
        (
            "tmdb.season",
            json!({ "tmdbId": 1399, "season": 1 }),
            "/3/tv/1399/season/1",
        ),
        ("tmdb.person", json!({ "personId": 287 }), "/3/person/287"),
        ("tmdb.trending", Value::Null, "/3/trending/all/week"),
        (
            "tmdb.similar",
            json!({ "mediaType": "movie", "tmdbId": 603 }),
            "/3/movie/603",
        ),
        (
            "tmdb.similar",
            json!({ "mediaType": "tv", "tmdbId": 1399 }),
            "/3/tv/1399",
        ),
    ]
}

// ---- tests ------------------------------------------------------------------

/// A lookup command added later must join [`lookups`].
#[test]
fn every_tmdb_lookup_command_is_covered() {
    let covered: Vec<&str> = lookups().iter().map(|(cmd, _, _)| *cmd).collect();
    for cmd in iptv_core::tmdb::rpc::COMMANDS {
        if matches!(cmd, "tmdb.testKey" | "tmdb.clearCache") {
            continue;
        }
        assert!(covered.contains(&cmd), "{cmd} has no error-contract case");
    }
}

/// A rejected key is an Auth error on every lookup, not an empty answer that
/// looks like "TMDB has nothing for this title".
#[tokio::test]
async fn rejected_key_reaches_the_caller_as_an_auth_error() {
    futures::future::join_all(lookups().into_iter().map(|(cmd, args, path)| async move {
        let e = env().await;
        e.stub
            .route(path, 401, json!({"status_message": "Invalid API key"}));
        let err = e.error(cmd, args.clone()).await;
        assert_eq!(err.code, RpcErrorCode::Auth, "{cmd} {args}: {err:?}");
        assert_eq!(e.stub.hits(path), 1, "{cmd} {args}: a 401 is not retried");
        assert_eq!(e.cache_rows(), 0, "{cmd} {args}: a failure was cached");
    }))
    .await;
}

/// A 5xx that outlasts the retries is a Server error, not `null` or `[]`.
#[tokio::test]
async fn server_errors_after_retries_reach_the_caller_as_server_errors() {
    let cases = lookups().into_iter().enumerate();
    futures::future::join_all(cases.map(|(i, (cmd, args, path))| async move {
        let e = env().await;
        let status = if i % 2 == 0 { 500 } else { 503 };
        e.stub
            .route(path, status, json!({"status_message": "boom"}));
        let err = e.error(cmd, args.clone()).await;
        assert_eq!(err.code, RpcErrorCode::Server, "{cmd} {args}: {err:?}");
        let tries = iptv_core::tmdb::config::RETRY_ATTEMPTS as usize;
        assert_eq!(e.stub.hits(path), tries, "{cmd} {args}: not retried");
        assert_eq!(e.cache_rows(), 0, "{cmd} {args}: a failure was cached");
    }))
    .await;
}

/// A lookup, the stub path that fails first, and the routes that answer
/// once TMDB works again.
type Recovery = (
    &'static str,
    Value,
    &'static str,
    Vec<(&'static str, Value)>,
);

/// A failed fetch leaves no row in memory or SQLite, so once the key works
/// the next call goes upstream and succeeds. One case per fetcher: details
/// by id (movie and show), title search, season, person and trending.
#[tokio::test]
async fn fetch_errors_are_never_cached_and_the_next_call_retries_upstream() {
    let cases: Vec<Recovery> = vec![
        (
            "tmdb.movie",
            json!({ "tmdbId": 603 }),
            "/3/movie/603",
            vec![("/3/movie/603", matrix_details())],
        ),
        (
            "tmdb.movie",
            json!({ "title": "The Matrix" }),
            "/3/search/movie",
            vec![
                ("/3/search/movie", matrix_search()),
                ("/3/movie/603", matrix_details()),
            ],
        ),
        (
            "tmdb.tv",
            json!({ "tmdbId": 1399 }),
            "/3/tv/1399",
            vec![("/3/tv/1399", got_details())],
        ),
        (
            "tmdb.season",
            json!({ "tmdbId": 1399, "season": 1 }),
            "/3/tv/1399/season/1",
            vec![("/3/tv/1399/season/1", got_season_one())],
        ),
        (
            "tmdb.person",
            json!({ "personId": 287 }),
            "/3/person/287",
            vec![("/3/person/287", person_287())],
        ),
        (
            "tmdb.trending",
            Value::Null,
            "/3/trending/all/week",
            vec![("/3/trending/all/week", trending_week())],
        ),
    ];
    futures::future::join_all(cases.into_iter().map(|(cmd, args, path, ok)| async move {
        let e = env().await;
        e.stub
            .route(path, 401, json!({"status_message": "Invalid API key"}));
        let err = e.error(cmd, args.clone()).await;
        assert_eq!(err.code, RpcErrorCode::Auth, "{cmd} {args}: {err:?}");
        assert_eq!(
            e.cache_rows(),
            0,
            "{cmd} {args}: the failure reached SQLite"
        );
        assert_eq!(
            e.tmdb.cache().memory_len(),
            0,
            "{cmd} {args}: the failure reached memory"
        );

        for (p, body) in ok {
            e.stub.route(p, 200, body);
        }
        let v = e
            .dispatch(cmd, args.clone())
            .await
            .unwrap_or_else(|err| panic!("{cmd} {args}: the cached failure came back: {err:?}"));
        assert!(
            !v.is_null() && v.as_array().is_none_or(|a| !a.is_empty()),
            "{cmd} {args}: the cached failure came back as {v}"
        );
        assert_eq!(
            e.stub.hits(path),
            2,
            "{cmd} {args}: no second upstream call"
        );
        assert!(
            e.cache_rows() > 0,
            "{cmd} {args}: the success is not cached"
        );
    }))
    .await;
}
