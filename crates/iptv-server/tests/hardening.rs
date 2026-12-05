//! Server mode hardening that has no login to fall back on.
//!
//! - No CORS: no response carries an `Access-Control-*` header and no
//!   preflight is answered, so other web origins cannot read the API.
//! - App responses carry the site CSP, `X-Frame-Options: SAMEORIGIN` and
//!   `X-Content-Type-Options: nosniff`.
//! - The binary binds 127.0.0.1 unless `--host` / `IPTV_HOST` says otherwise,
//!   so a default start never exposes the API to the network.
//! - The HLS rewriter never carries `park=1` into segment or key URIs: hls.js
//!   never releases a parked body, so a parked segment would hold the
//!   provider's connection.
//! - The media proxy streams the upstream body: an endless live MPEG-TS
//!   stream must start playing, which whole-body buffering would prevent.

use axum::http::{header, HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use iptv_core::events::{AppEvent, BroadcastSink};
use iptv_core::rpc::build_router;
use iptv_core::AppState;
use iptv_server::{Server, ServerOptions};
use std::net::IpAddr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::broadcast;

const INDEX: &str = "<!doctype html><title>spa-index</title>";
const ASSET: &str = "/assets/index-Bk3a9_zQ.js";

struct Harness {
    base: String,
    http: reqwest::Client,
    server: Server,
    _tmp: tempfile::TempDir,
}

async fn start() -> Harness {
    let tmp = tempfile::tempdir().unwrap();
    let dist = tmp.path().join("dist");
    std::fs::create_dir_all(dist.join("assets")).unwrap();
    std::fs::write(dist.join("index.html"), INDEX).unwrap();
    std::fs::write(dist.join(ASSET.trim_start_matches('/')), "console.log(1)").unwrap();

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
    Harness {
        base: format!("http://{addr}"),
        http: reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .unwrap(),
        server,
        _tmp: tmp,
    }
}

impl Harness {
    async fn add_source(&self, id: &str, kind: &str, config: serde_json::Value) {
        let (id, kind, config) = (id.to_owned(), kind.to_owned(), config.to_string());
        self.server
            .app
            .db_call(move |c| {
                c.execute(
                    "INSERT INTO sources(id, kind, name, config_json) VALUES (?1, ?2, ?1, ?3)",
                    [&id, &kind, &config],
                )?;
                Ok(())
            })
            .await
            .unwrap();
    }

    fn proxy_url(&self, target: &str, source_id: &str) -> String {
        let mut u = url::Url::parse(&format!("{}/api/proxy", self.base)).unwrap();
        u.query_pairs_mut()
            .append_pair("url", target)
            .append_pair("sourceId", source_id);
        u.to_string()
    }
}

/// Serves `app` on a loopback port; returns its base URL.
async fn serve(app: Router) -> String {
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

/// Names of the `Access-Control-*` headers in a response.
fn cors_headers(h: &HeaderMap) -> Vec<String> {
    h.keys()
        .map(|k| k.as_str().to_owned())
        .filter(|k| k.starts_with("access-control-"))
        .collect()
}

// ---------------------------------------------------------------------------
// No CORS
// ---------------------------------------------------------------------------

/// Every route server mode serves, including the media routes the desktop
/// twin (the loopback proxy) answers with CORS for its webview.
const ROUTES: [&str; 11] = [
    "/api/rpc/app.ping",
    "/api/health",
    "/api/events",
    "/api/proxy",
    "/api/img",
    "/api/files/x",
    "/api/recordings/x",
    "/api/unknown",
    "/",
    "/settings/general",
    ASSET,
];

/// A foreign page, and a desktop webview origin (one the desktop twin's CORS
/// layer answers).
const ORIGINS: [&str; 2] = ["http://evil.example", "http://tauri.localhost"];

/// Server mode has no login: a CORS header or an answered preflight would let
/// any web page the user visits read and drive the API.
#[tokio::test]
async fn server_mode_sends_no_cors_headers_and_answers_no_preflight() {
    let stub = serve(
        Router::new()
            .route(
                "/live/1.ts",
                get(|| async { ([(header::CONTENT_TYPE, "video/mp2t")], ts_packet()) }),
            )
            .route(
                "/logo.svg",
                get(|| async {
                    (
                        [(header::CONTENT_TYPE, "image/svg+xml")],
                        "<svg xmlns='http://www.w3.org/2000/svg'/>",
                    )
                }),
            ),
    )
    .await;
    let h = start().await;
    h.add_source(
        "m3u-1",
        "m3u",
        serde_json::json!({ "origin": "url", "url": format!("{stub}/list.m3u") }),
    )
    .await;

    for origin in ORIGINS {
        for path in ROUTES {
            for method in ["GET", "POST"] {
                let r = h
                    .http
                    .request(reqwest::Method::OPTIONS, format!("{}{path}", h.base))
                    .header(header::ORIGIN, origin)
                    .header(header::ACCESS_CONTROL_REQUEST_METHOD, method)
                    .header(
                        header::ACCESS_CONTROL_REQUEST_HEADERS,
                        "content-type, range",
                    )
                    .send()
                    .await
                    .unwrap();
                let what = format!("preflight {method} {path} from {origin}");
                assert!(
                    !r.status().is_success(),
                    "{what} was answered with {}",
                    r.status()
                );
                assert_eq!(cors_headers(r.headers()), Vec::<String>::new(), "{what}");
            }
        }

        // Plain reads, errors included.
        for path in ROUTES {
            let r = h
                .http
                .get(format!("{}{path}", h.base))
                .header(header::ORIGIN, origin)
                .send()
                .await
                .unwrap();
            let what = format!("GET {path} from {origin}");
            assert_eq!(cors_headers(r.headers()), Vec::<String>::new(), "{what}");
        }

        // Successful media replies.
        let mut img = url::Url::parse(&format!("{}/api/img", h.base)).unwrap();
        img.query_pairs_mut()
            .append_pair("url", &format!("{stub}/logo.svg"))
            .append_pair("sourceId", "m3u-1");
        for url in [
            h.proxy_url(&format!("{stub}/live/1.ts"), "m3u-1"),
            img.to_string(),
        ] {
            let r = h
                .http
                .get(&url)
                .header(header::ORIGIN, origin)
                .header(header::RANGE, "bytes=0-")
                .send()
                .await
                .unwrap();
            assert!(r.status().is_success(), "{url}: {}", r.status());
            assert_eq!(
                cors_headers(r.headers()),
                Vec::<String>::new(),
                "{url} from {origin}"
            );
        }
    }

    // A same-origin write succeeds and still carries no CORS header.
    let r = h
        .http
        .post(format!("{}/api/rpc/app.ping", h.base))
        .header(header::ORIGIN, &h.base)
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_eq!(cors_headers(r.headers()), Vec::<String>::new());
}

// ---------------------------------------------------------------------------
// Security headers
// ---------------------------------------------------------------------------

/// The SPA and the JSON API carry the site CSP, refuse foreign framing and
/// forbid MIME sniffing. (Proxy and file responses carry the sandbox CSP
/// instead, by design.)
#[tokio::test]
async fn app_responses_carry_the_site_csp_and_framing_and_sniffing_guards() {
    let h = start().await;
    let get = |path: &str| h.http.get(format!("{}{path}", h.base)).send();
    let mut responses = vec![
        ("/", get("/").await.unwrap()),
        ("/api/health", get("/api/health").await.unwrap()),
        ("/settings/general", get("/settings/general").await.unwrap()),
        (ASSET, get(ASSET).await.unwrap()),
        ("/api/unknown", get("/api/unknown").await.unwrap()),
    ];
    responses.push((
        "POST /api/rpc/app.info",
        h.http
            .post(format!("{}/api/rpc/app.info", h.base))
            .send()
            .await
            .unwrap(),
    ));
    for (what, r) in &responses {
        let hd = r.headers();
        assert_eq!(
            hd.get(header::CONTENT_SECURITY_POLICY)
                .and_then(|v| v.to_str().ok()),
            Some(iptv_server::guard::SITE_CSP),
            "{what}"
        );
        assert_eq!(
            hd.get(header::X_FRAME_OPTIONS)
                .and_then(|v| v.to_str().ok()),
            Some("SAMEORIGIN"),
            "{what}"
        );
        assert_eq!(
            hd.get(header::X_CONTENT_TYPE_OPTIONS)
                .and_then(|v| v.to_str().ok()),
            Some("nosniff"),
            "{what}"
        );
    }
}

// ---------------------------------------------------------------------------
// Loopback bind by default
// ---------------------------------------------------------------------------

/// Problems with the `host` CLI argument of `main.rs`: it must read
/// `IPTV_HOST`, default to a loopback address, and be what the listener binds.
fn host_arg_problems(main_rs: &str) -> Vec<String> {
    let src = main_rs.replace("\r\n", "\n");
    let mut problems = Vec::new();
    let Some(field) = src.find("host: IpAddr,") else {
        return vec!["no `host: IpAddr` field in Args".into()];
    };
    let before = &src[..field];
    let Some(attr_start) = before.rfind("#[arg(") else {
        return vec!["the host field has no #[arg(...)] attribute".into()];
    };
    let attr = before[attr_start..].trim_end();
    // The attribute must end right before the field (nothing else between).
    if !attr.ends_with(")]") || attr.matches("#[").count() != 1 {
        problems.push(format!(
            "could not isolate the host field's attribute: {attr}"
        ));
        return problems;
    }
    let value_of = |key: &str| -> Option<String> {
        let at = attr.find(&format!("{key} = \""))? + key.len() + 4;
        let len = attr[at..].find('"')?;
        Some(attr[at..at + len].to_owned())
    };
    match value_of("env") {
        Some(env) if env == "IPTV_HOST" => {}
        other => problems.push(format!("host env is {other:?}, want IPTV_HOST")),
    }
    match value_of("default_value") {
        Some(v) => match v.parse::<IpAddr>() {
            Ok(ip) if ip.is_loopback() => {}
            Ok(ip) => problems.push(format!("host defaults to {ip}, which is not loopback")),
            Err(_) => problems.push(format!("host default {v:?} is not an IP address")),
        },
        None => problems.push("host has no default_value".into()),
    }
    if !src.contains("TcpListener::bind((args.host, args.port))") {
        problems.push("the listener does not bind (args.host, args.port)".into());
    }
    problems
}

/// A default start must not expose the login-less API to the network.
#[test]
fn server_binds_loopback_unless_iptv_host_says_otherwise() {
    let problems = host_arg_problems(include_str!("../src/main.rs"));
    assert!(problems.is_empty(), "{problems:#?}");
}

#[test]
fn host_arg_check_flags_a_wildcard_default_and_a_missing_env() {
    let ok = "struct Args {\r\n    /// Interface.\r\n    #[arg(long, env = \"IPTV_HOST\", default_value = \"127.0.0.1\")]\r\n    host: IpAddr,\r\n}\r\nlet l = TcpListener::bind((args.host, args.port));\r\n";
    assert_eq!(host_arg_problems(ok), Vec::<String>::new());

    let wildcard = ok.replace("127.0.0.1", "0.0.0.0");
    let p = host_arg_problems(&wildcard);
    assert!(
        p.iter().any(|m| m.contains("not loopback")),
        "a 0.0.0.0 default was not flagged: {p:?}"
    );

    let no_env = ok.replace("env = \"IPTV_HOST\", ", "");
    let p = host_arg_problems(&no_env);
    assert!(p.iter().any(|m| m.contains("IPTV_HOST")), "{p:?}");

    let other_bind = ok.replace("(args.host, args.port)", "((\"0.0.0.0\", args.port))");
    assert!(!host_arg_problems(&other_bind).is_empty());
}

// ---------------------------------------------------------------------------
// HLS rewriting never carries park=1
// ---------------------------------------------------------------------------

const PLAYLIST: &str = "#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-KEY:METHOD=AES-128,URI=\"key.bin\"\n#EXT-X-MAP:URI=\"init.mp4\"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID=\"aud\",NAME=\"en\",URI=\"audio/en.m3u8\"\n#EXTINF:2.0,\nseg1.ts\n#EXTINF:2.0,\n/abs/seg2.ts\n#EXTINF:2.0,\nhttp://cdn.example/seg3.ts?token=a\n";

/// Every URI a playlist line carries: URI lines and `URI="..."` values.
fn playlist_uris(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in text.lines().map(str::trim).filter(|l| !l.is_empty()) {
        if !line.starts_with('#') {
            out.push(line.to_owned());
            continue;
        }
        let mut rest = line;
        while let Some(i) = rest.find("URI=\"") {
            let tail = &rest[i + 5..];
            let end = tail.find('"').unwrap();
            out.push(tail[..end].to_owned());
            rest = &tail[end + 1..];
        }
    }
    out
}

/// hls.js never releases a parked segment, so `park=1` on the playlist
/// request must not reach the segment, key, map or rendition URIs.
#[tokio::test]
async fn hls_rewriter_never_carries_park_into_segment_or_key_uris() {
    let stub = serve(Router::new().route(
        "/live/index.m3u8",
        get(|| async {
            (
                [(header::CONTENT_TYPE, "application/vnd.apple.mpegurl")],
                PLAYLIST,
            )
        }),
    ))
    .await;
    let h = start().await;
    h.add_source(
        "m3u-1",
        "m3u",
        serde_json::json!({ "origin": "url", "url": format!("{stub}/list.m3u") }),
    )
    .await;

    for extra in ["&park=1", "&park=1&ua=TestUA%2F1"] {
        let url = h.proxy_url(&format!("{stub}/live/index.m3u8"), "m3u-1") + extra;
        let r = h.http.get(&url).send().await.unwrap();
        assert_eq!(r.status(), 200, "{extra}");
        let text = r.text().await.unwrap();
        let uris = playlist_uris(&text);
        assert_eq!(uris.len(), 6, "{text}");
        for uri in &uris {
            assert!(uri.starts_with("/api/proxy?url="), "unproxied: {uri}");
            assert!(uri.contains("sourceId=m3u-1"), "{uri}");
            assert!(!uri.contains("park="), "park carried into {uri}");
        }
    }
}

// ---------------------------------------------------------------------------
// Streaming, never whole-body buffering
// ---------------------------------------------------------------------------

/// One MPEG-TS packet: sync byte then filler.
fn ts_packet() -> Vec<u8> {
    let mut p = vec![0xFFu8; 188];
    p[0] = 0x47;
    p
}

/// An upstream body that sends one packet and then never ends.
fn endless(content_type: &'static str, length: Option<u64>) -> Response {
    use futures::StreamExt;
    let first =
        futures::stream::once(async { Ok::<_, std::io::Error>(bytes::Bytes::from(ts_packet())) });
    let body = first.chain(futures::stream::pending());
    let mut res = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, content_type);
    if let Some(n) = length {
        res = res.header(header::CONTENT_LENGTH, n);
    }
    res.body(axum::body::Body::from_stream(body))
        .unwrap()
        .into_response()
}

/// Live MPEG-TS never ends: the proxy must pass the first bytes on as they
/// arrive, or the player waits forever. Covers a typed live stream, an
/// untyped one (the proxy sniffs its first bytes) and a body of known length
/// (the read-ahead path).
#[tokio::test]
async fn proxy_streams_an_endless_live_body_instead_of_buffering_it() {
    let stub = serve(
        Router::new()
            .route("/live/1.ts", get(|| async { endless("video/mp2t", None) }))
            .route(
                "/live/2.ts",
                get(|| async { endless("application/octet-stream", None) }),
            )
            .route(
                "/movie/3.ts",
                get(|| async { endless("video/mp2t", Some(1 << 30)) }),
            ),
    )
    .await;
    let h = start().await;
    h.add_source(
        "x-1",
        "xtream",
        serde_json::json!({ "serverUrl": stub, "username": "u", "password": "p" }),
    )
    .await;

    for path in ["/live/1.ts", "/live/2.ts", "/movie/3.ts"] {
        let url = h.proxy_url(&format!("{stub}{path}"), "x-1");
        let first = tokio::time::timeout(Duration::from_secs(5), async {
            let mut r = h.http.get(&url).send().await.unwrap();
            assert_eq!(r.status(), 200, "{path}");
            r.chunk().await.unwrap()
        })
        .await
        .unwrap_or_else(|_| panic!("{path}: no body bytes within 5 s; the proxy buffers"));
        let chunk = first.unwrap_or_else(|| panic!("{path}: the body ended"));
        assert_eq!(chunk.first(), Some(&0x47), "{path}");
    }
}
