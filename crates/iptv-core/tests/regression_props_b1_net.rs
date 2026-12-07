//! Property tests for server-mode trust (hardening run, bugs-rust-1):
//!
//! - f816df3e: a source's own private `host:port` was trusted by host name,
//!   so a fetch for that source of a URL on the same name and another port
//!   (a download, a logo, a redirect) reached a private address.
//!
//! Upstreams listen on 127.0.0.1; `localhost` stands in for a host name that
//! resolves to a private address.

use axum::extract::{Request, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use iptv_core::events::BroadcastSink;
use iptv_core::http::{self, ServerMode};
use iptv_core::{sources, AppState};
use parking_lot::Mutex;
use proptest::prelude::*;
use proptest::test_runner::Config;
use serde_json::json;
use std::sync::Arc;

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

/// What an upstream was asked for.
type Hits = Arc<Mutex<Vec<String>>>;

async fn handler(State(hits): State<Hits>, req: Request) -> Response {
    let path = req.uri().path().to_string();
    hits.lock().push(path.clone());
    let query = req.uri().query().unwrap_or_default().to_string();
    match path.as_str() {
        "/list.m3u" => {
            "#EXTM3U\n#EXTINF:-1 tvg-id=\"a\",A\nhttp://example.com/a.ts\n".into_response()
        }
        "/redir" => {
            let to = url::form_urlencoded::parse(query.as_bytes())
                .find(|(k, _)| k == "to")
                .map(|(_, v)| v.into_owned())
                .unwrap_or_default();
            (StatusCode::FOUND, [(header::LOCATION, to)]).into_response()
        }
        p => format!("SECRET-BODY {p}").into_response(),
    }
}

/// Listens on 127.0.0.1 and addresses itself as `http://localhost:<port>`.
async fn upstream() -> (String, Hits) {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    let hits: Hits = Arc::default();
    let app = Router::new().fallback(handler).with_state(hits.clone());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://localhost:{port}"), hits)
}

async fn get(client: reqwest::Client, url: &str) -> Result<String, String> {
    let resp = http::send(client.get(url))
        .await
        .map_err(|e| e.to_string())?;
    resp.text().await.map_err(|e| e.to_string())
}

proptest! {
    #![proptest_config(Config { cases: 12, max_shrink_iters: 16, failure_persistence: None, ..Config::default() })]

    /// f816df3e: for a source on a private `host:port`, a fetch of any path
    /// on exactly that authority is served, and one on the same name and
    /// another port, asked directly or reached by a redirect from the
    /// source's own port, is refused before it connects.
    #[test]
    fn a_source_is_trusted_on_its_exact_port_only(
        path in "/secret-[a-z0-9]{1,12}",
        redirected in any::<bool>(),
    ) {
        rt().block_on(async {
            let dir = tempfile::tempdir().unwrap();
            let (sink, _events) = BroadcastSink::channel(1_000);
            let st = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
                .await
                .unwrap();
            ServerMode::install(&st, false).expect("server mode installed");
            iptv_core::m3u::init(st.clone()).await.unwrap();
            let (own, _) = upstream().await;
            let (other, other_hits) = upstream().await;
            let id = sources::add(
                st.clone(),
                serde_json::from_value(json!({
                    "kind": "m3u", "name": "nas", "m3u": { "url": format!("{own}/list.m3u") },
                }))
                .unwrap(),
            )
            .await
            .map(|s| s.id)
            .map_err(|e| format!("{e:?}"))
            .expect("own private host is trusted for its source");

            let mine = format!("{own}{path}");
            let body = get(http::source_client(&st, &id, &mine).await, &mine).await;
            prop_assert_eq!(body, Ok(format!("SECRET-BODY {path}")));

            let elsewhere = format!("{other}{path}");
            let asked = if redirected {
                let q: String = url::form_urlencoded::byte_serialize(elsewhere.as_bytes()).collect();
                format!("{own}/redir?to={q}")
            } else {
                elsewhere.clone()
            };
            let err = get(http::source_client(&st, &id, &asked).await, &asked).await;
            prop_assert!(
                err.as_ref().is_err_and(|e| e.contains("--allow-private-targets")),
                "{} gave {:?}",
                asked,
                err
            );
            prop_assert!(!other_hits.lock().contains(&path), "the other port was reached");
            Ok(())
        })?;
    }
}
