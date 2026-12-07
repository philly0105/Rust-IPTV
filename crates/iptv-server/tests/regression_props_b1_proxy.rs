//! Property test for the proxy's source lookup (hardening run, bugs-rust-1):
//!
//! - 526fe840: a proxied request read its source row through the shared
//!   pool, so while an import held the write lock and plain writers parked
//!   every pooled connection, a segment request waited the pool's 15 s and
//!   failed with 500.
//!
//! `localhost` stands in for a host name that resolves privately.

use axum::extract::Request;
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::Router;
use iptv_core::events::{AppEvent, BroadcastSink};
use iptv_core::rpc::build_router;
use iptv_core::AppState;
use iptv_server::{Server, ServerOptions};
use proptest::prelude::*;
use proptest::test_runner::Config;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::broadcast;

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap()
}

async fn upstream(req: Request) -> Response {
    let path = req.uri().path().to_string();
    (
        [(header::CONTENT_TYPE, "video/mp2t")],
        format!("SEGMENT {path}"),
    )
        .into_response()
}

async fn start() -> (String, Server, tempfile::TempDir) {
    let tmp = tempfile::tempdir().unwrap();
    let dist = tmp.path().join("dist");
    std::fs::create_dir_all(&dist).unwrap();
    std::fs::write(dist.join("index.html"), "<!doctype html>").unwrap();
    let (tx, _) = broadcast::channel::<AppEvent>(64);
    let app = AppState::new(
        tmp.path().join("data"),
        Arc::new(BroadcastSink(tx.clone())),
        false,
    )
    .await
    .unwrap();
    let server = Server::new(app, Arc::new(build_router()), tx, ServerOptions::new(dist));
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let addr = listener.local_addr().unwrap();
    let router = iptv_server::router(server.clone());
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    (format!("http://{addr}"), server, tmp)
}

/// Status of a proxied GET, 0 when it did not answer within 3 s.
async fn proxy(http: &reqwest::Client, base: &str, target: &str, source: &str) -> (u16, String) {
    let mut u = url::Url::parse(&format!("{base}/api/proxy")).unwrap();
    u.query_pairs_mut()
        .append_pair("url", target)
        .append_pair("sourceId", source);
    match http.get(u).send().await {
        Ok(r) => (r.status().as_u16(), r.text().await.unwrap_or_default()),
        Err(e) => (0, e.to_string()),
    }
}

proptest! {
    #![proptest_config(Config { cases: 4, max_shrink_iters: 0, failure_persistence: None, ..Config::default() })]

    /// 526fe840: while the write lock is held and plain writers park every
    /// pooled connection, any proxied request for a source is answered at
    /// once, and the row is still read per request (a removed source is a
    /// 404).
    #[test]
    fn a_proxied_request_passes_while_writers_park_the_pool(
        id in "[a-z]{1,8}",
        paths in prop::collection::vec(r"/seg-[0-9]{1,6}\.ts", 1..=4),
    ) {
        rt().block_on(async {
            let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
            let port = listener.local_addr().unwrap().port();
            tokio::spawn(async move {
                axum::serve(listener, Router::new().fallback(upstream)).await.unwrap()
            });
            let (base, server, _tmp) = start().await;
            let named = format!("http://localhost:{port}");
            let config = serde_json::json!({ "url": format!("{named}/list.m3u") }).to_string();
            let row = id.clone();
            server
                .app
                .db_call(move |c| {
                    c.execute(
                        "INSERT INTO sources(id, kind, name, config_json) VALUES (?1, 'm3u', ?1, ?2)",
                        [&row, &config],
                    )?;
                    Ok(())
                })
                .await
                .unwrap();

            let holder = rusqlite::Connection::open(server.app.db_path()).unwrap();
            holder.execute_batch("BEGIN IMMEDIATE").unwrap();
            let long = iptv_core::db::long_write();
            let writers: Vec<_> = (0..iptv_core::db::POOL_MAX)
                .map(|i| {
                    let app = server.app.clone();
                    tokio::spawn(async move {
                        app.db_call(move |c| {
                            c.execute(
                                "INSERT INTO app_state(key, value) VALUES (?1, 'x')",
                                [format!("w{i}")],
                            )?;
                            Ok(())
                        })
                        .await
                    })
                })
                .collect();
            tokio::time::sleep(Duration::from_millis(500)).await;

            let http = reqwest::Client::builder()
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap();
            let mut answers = Vec::new();
            for path in &paths {
                let started = Instant::now();
                let answer = proxy(&http, &base, &format!("{named}{path}"), &id).await;
                answers.push((answer, started.elapsed()));
            }
            holder.execute_batch("COMMIT").unwrap();
            for w in writers {
                w.await.unwrap().unwrap();
            }
            drop(long);
            for (path, ((status, body), took)) in paths.iter().zip(&answers) {
                prop_assert_eq!(*status, 200, "{} after {:?}: {}", path, took, body);
                prop_assert_eq!(body, &format!("SEGMENT {path}"));
            }

            let gone = id.clone();
            server
                .app
                .db_call(move |c| Ok(c.execute("DELETE FROM sources WHERE id = ?1", [&gone])?))
                .await
                .unwrap();
            let (status, _) = proxy(&http, &base, &format!("{named}/seg-gone.ts"), &id).await;
            prop_assert_eq!(status, 404);
            Ok(())
        })?;
    }
}
