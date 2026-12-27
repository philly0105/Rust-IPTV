//! Loop 3 (core-serve, L3-perf-core-8): server mode compresses RPC replies
//! and the built UI for clients that accept it (brotli or gzip, 1 KiB and
//! up), serves precompressed assets as they are, and leaves small replies,
//! images and clients without `Accept-Encoding` alone. The media proxy
//! compresses the HLS playlists it rewrites and nothing else.

use axum::http::header;
use axum::response::IntoResponse;
use axum::routing::get;
use axum::Router;
use iptv_core::events::{AppEvent, BroadcastSink};
use iptv_core::rpc::build_router;
use iptv_core::AppState;
use iptv_server::{Server, ServerOptions};
use serde_json::{json, Value};
use std::io::Read;
use std::sync::Arc;
use tokio::sync::broadcast;

const BIG_ASSET: &str = "/assets/index-Bk3a9_zQ.js";
const PRE_ASSET: &str = "/assets/vendor-C1x2y3z4.js";

struct Harness {
    base: String,
    /// No automatic decompression: the test sees the bytes on the wire.
    raw: reqwest::Client,
    _tmp: tempfile::TempDir,
}

fn big_js() -> String {
    (0..2000)
        .map(|i| format!("export const v{i} = \"value number {i}\";\n"))
        .collect()
}

async fn start() -> Harness {
    let tmp = tempfile::tempdir().unwrap();
    let dist = tmp.path().join("dist");
    std::fs::create_dir_all(dist.join("assets")).unwrap();
    std::fs::write(dist.join("index.html"), "<!doctype html><title>x</title>").unwrap();
    std::fs::write(dist.join(BIG_ASSET.trim_start_matches('/')), big_js()).unwrap();
    let pre = dist.join(PRE_ASSET.trim_start_matches('/'));
    std::fs::write(&pre, big_js()).unwrap();
    // A precompressed copy (what a build step would emit), marked so the
    // test can tell it from an on-the-fly result.
    std::fs::write(pre.with_extension("js.br"), b"PRECOMPRESSED-BROTLI").unwrap();

    let (tx, _) = broadcast::channel::<AppEvent>(64);
    let app = AppState::new(
        tmp.path().join("data"),
        Arc::new(BroadcastSink(tx.clone())),
        false,
    )
    .await
    .unwrap();
    let mut opts = ServerOptions::new(dist);
    opts.allow_private_targets = true;
    let server = Server::new(app, Arc::new(build_router()), tx, opts);
    let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
        .await
        .unwrap();
    let addr = listener.local_addr().unwrap();
    let router = iptv_server::router(server);
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    Harness {
        base: format!("http://{addr}"),
        raw: reqwest::Client::builder()
            .no_gzip()
            .no_brotli()
            .build()
            .unwrap(),
        _tmp: tmp,
    }
}

/// `epg.nowNext` args for `n` refs without a guide: about 15 reply bytes each.
fn now_next_args(n: usize) -> Value {
    let refs: Vec<Value> = (0..n)
        .map(|i| json!({ "sourceId": "s", "contentType": "live", "itemId": i.to_string() }))
        .collect();
    json!({ "refs": refs })
}

impl Harness {
    async fn rpc(&self, cmd: &str, args: &Value, encoding: Option<&str>) -> reqwest::Response {
        let mut req = self
            .raw
            .post(format!("{}/api/rpc/{cmd}", self.base))
            .json(args);
        if let Some(e) = encoding {
            req = req.header(header::ACCEPT_ENCODING, e);
        }
        req.send().await.unwrap()
    }

    async fn get(&self, path: &str, encoding: &str) -> reqwest::Response {
        self.raw
            .get(format!("{}{path}", self.base))
            .header(header::ACCEPT_ENCODING, encoding)
            .send()
            .await
            .unwrap()
    }
}

fn encoding(res: &reqwest::Response) -> Option<String> {
    res.headers()
        .get(header::CONTENT_ENCODING)
        .map(|v| v.to_str().unwrap().to_owned())
}

fn gunzip(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(bytes)
        .read_to_end(&mut out)
        .unwrap();
    out
}

#[tokio::test]
async fn rpc_replies_are_compressed_for_clients_that_accept_it() {
    let h = start().await;
    let args = now_next_args(200);
    let plain = h.rpc("epg.nowNext", &args, None).await;
    assert_eq!(plain.status(), 200);
    assert_eq!(encoding(&plain), None, "no Accept-Encoding, no compression");
    let plain = plain.bytes().await.unwrap();
    assert!(plain.len() > 2000, "{}", plain.len());

    let br = h.rpc("epg.nowNext", &args, Some("gzip, deflate, br")).await;
    assert_eq!(br.status(), 200);
    assert_eq!(encoding(&br).as_deref(), Some("br"));
    let vary = br.headers().get(header::VARY).unwrap().to_str().unwrap();
    assert!(
        vary.to_ascii_lowercase().contains("accept-encoding"),
        "{vary}"
    );
    assert!(br.bytes().await.unwrap().len() * 5 < plain.len());

    let gz = h.rpc("epg.nowNext", &args, Some("gzip")).await;
    assert_eq!(encoding(&gz).as_deref(), Some("gzip"));
    let body = gunzip(&gz.bytes().await.unwrap());
    let a: Value = serde_json::from_slice(&body).unwrap();
    let b: Value = serde_json::from_slice(&plain).unwrap();
    assert_eq!(a, b, "the same reply, compressed");
}

#[tokio::test]
async fn small_rpc_replies_are_sent_as_they_are() {
    let h = start().await;
    let res = h
        .rpc("epg.nowNext", &now_next_args(1), Some("br, gzip"))
        .await;
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res), None);
}

#[tokio::test]
async fn ui_assets_are_compressed_and_precompressed_copies_win() {
    let h = start().await;
    let res = h.get(BIG_ASSET, "gzip").await;
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res).as_deref(), Some("gzip"));
    let cache = res.headers().get(header::CACHE_CONTROL).unwrap().clone();
    assert_eq!(cache, iptv_server::static_files::IMMUTABLE);
    assert_eq!(gunzip(&res.bytes().await.unwrap()), big_js().as_bytes());

    let res = h.get(PRE_ASSET, "br").await;
    assert_eq!(encoding(&res).as_deref(), Some("br"));
    assert_eq!(
        res.bytes().await.unwrap().as_ref(),
        b"PRECOMPRESSED-BROTLI",
        "the .br file, not compressed again"
    );

    // A Range request gets the plain bytes it asked for.
    let res = h
        .raw
        .get(format!("{}{BIG_ASSET}", h.base))
        .header(header::ACCEPT_ENCODING, "gzip")
        .header(header::RANGE, "bytes=0-9")
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 206);
    assert_eq!(encoding(&res), None);
    assert_eq!(
        res.bytes().await.unwrap().as_ref(),
        &big_js().as_bytes()[..10]
    );
}

#[tokio::test]
async fn images_are_never_compressed() {
    let h = start().await;
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg'>{}</svg>",
        "<rect width='1' height='1'/>".repeat(200)
    );
    let body = svg.clone();
    let app = Router::new().route(
        "/logo.svg",
        get(move || {
            let body = body.clone();
            async move { ([(header::CONTENT_TYPE, "image/svg+xml")], body) }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let upstream = format!("http://{}/logo.svg", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let mut url = url::Url::parse(&format!("{}/api/img", h.base)).unwrap();
    url.query_pairs_mut().append_pair("url", &upstream);
    let res = h
        .raw
        .get(url)
        .header(header::ACCEPT_ENCODING, "br, gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res), None);
    assert_eq!(res.bytes().await.unwrap().as_ref(), svg.as_bytes());
}

/// L3-serve-ui-3: a deep link (the SPA fallback) gets the build's
/// precompressed `index.html.br` when the client accepts br, like `/` does,
/// and the plain file when there is none or the client does not accept br.
#[tokio::test]
async fn deep_links_get_the_precompressed_index() {
    let h = start().await;
    let index = h._tmp.path().join("dist").join("index.html");
    let plain = std::fs::read(&index).unwrap();

    let res = h.get("/live/x", "gzip, deflate, br").await;
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res), None, "no index.html.br: the plain file");
    assert_eq!(res.bytes().await.unwrap().as_ref(), plain.as_slice());

    std::fs::write(index.with_extension("html.br"), b"PRECOMPRESSED-INDEX").unwrap();
    let res = h.get("/live/x", "gzip, deflate, br").await;
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res).as_deref(), Some("br"));
    let cache = res.headers().get(header::CACHE_CONTROL).unwrap().clone();
    assert_eq!(cache, iptv_server::static_files::NO_CACHE);
    let mime = res.headers().get(header::CONTENT_TYPE).unwrap().clone();
    assert!(mime.to_str().unwrap().starts_with("text/html"), "{mime:?}");
    assert_eq!(res.bytes().await.unwrap().as_ref(), b"PRECOMPRESSED-INDEX");

    let res = h.get("/live/x", "identity").await;
    assert_eq!(res.status(), 200);
    assert_eq!(encoding(&res), None, "a client without br: the plain file");
    assert_eq!(res.bytes().await.unwrap().as_ref(), plain.as_slice());
}

fn long_playlist() -> String {
    let mut out = String::from("#EXTM3U\n#EXT-X-TARGETDURATION:6\n");
    for i in 0..1200 {
        out.push_str(&format!("#EXTINF:6.000,\nseg-{i}.ts\n"));
    }
    out + "#EXT-X-ENDLIST\n"
}

/// The start of [`long_playlist`], then `rest` 100 ms later.
fn playlist_start_then(rest: Option<Result<bytes::Bytes, std::io::Error>>) -> axum::body::Body {
    use futures::StreamExt;
    let text = long_playlist();
    let start = bytes::Bytes::copy_from_slice(&text.as_bytes()[..text.len() / 2]);
    let rest = async move {
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
        match rest {
            Some(rest) => rest,
            None => std::future::pending().await,
        }
    };
    let start = futures::stream::once(async move { Ok(start) });
    axum::body::Body::from_stream(start.chain(futures::stream::once(rest)))
}

/// A stream server; returns its base URL.
async fn stream_server() -> String {
    let typed = |ct: &'static str| {
        get(move || async move { ([(header::CONTENT_TYPE, ct)], long_playlist()) })
    };
    let segment = |req: axum::extract::Request| async move {
        let body = "x".repeat(4000);
        if req.headers().contains_key(header::RANGE) {
            let part = [
                (header::CONTENT_TYPE, "video/mp2t"),
                (header::CONTENT_RANGE, "bytes 0-1999/4000"),
            ];
            (
                axum::http::StatusCode::PARTIAL_CONTENT,
                part,
                body[..2000].to_owned(),
            )
                .into_response()
        } else {
            let whole = [
                (header::CONTENT_TYPE, "video/mp2t"),
                (header::ETAG, "\"v1\""),
            ];
            (whole, body).into_response()
        }
    };
    let live = || async {
        use futures::StreamExt;
        let head = bytes::Bytes::from(vec![0x47_u8; 1880]);
        let head = futures::stream::once(async move { Ok::<_, std::io::Error>(head) });
        let body = axum::body::Body::from_stream(head.chain(futures::stream::pending()));
        ([(header::CONTENT_TYPE, "video/mp2t")], body)
    };
    let hls = || [(header::CONTENT_TYPE, "application/x-mpegURL")];
    let cut = || Some(Err(std::io::Error::other("connection dropped")));
    let app = Router::new()
        .route("/typed.m3u8", typed("application/x-mpegURL"))
        .route("/plain", typed("text/plain"))
        .route("/untyped", typed("application/octet-stream"))
        .route("/seg.ts", get(segment))
        .route("/live.ts", get(live))
        .route(
            "/stall.m3u8",
            get(move || async move { (hls(), playlist_start_then(None)) }),
        )
        .route(
            "/cut.m3u8",
            get(move || async move { (hls(), playlist_start_then(cut())) }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    base
}

fn proxied(target: &str) -> String {
    let mut url = url::Url::parse("http://x/api/proxy").unwrap();
    url.query_pairs_mut().append_pair("url", target);
    format!("/api/proxy?{}", url.query().unwrap())
}

#[tokio::test]
async fn proxied_playlists_are_compressed_whatever_the_upstream_calls_them() {
    let h = start().await;
    let up = stream_server().await;
    for name in ["typed.m3u8", "plain", "untyped"] {
        let path = proxied(&format!("{up}/{name}"));
        let plain = h.raw.get(format!("{}{path}", h.base)).send().await.unwrap();
        assert_eq!(encoding(&plain), None, "{name}: no Accept-Encoding");
        let plain = plain.bytes().await.unwrap();
        assert!(plain.starts_with(b"#EXTM3U\n") && plain.ends_with(b"#EXT-X-ENDLIST\n"));
        let identity = h.get(&path, "identity").await;
        assert_eq!(encoding(&identity), None, "{name}");
        assert_eq!(identity.bytes().await.unwrap(), plain, "{name}");

        let gz = h.get(&path, "gzip, deflate").await;
        assert_eq!(gz.status(), 200);
        assert_eq!(encoding(&gz).as_deref(), Some("gzip"), "{name}");
        let headers = gz.headers().clone();
        assert_eq!(headers[header::VARY], "accept-encoding");
        assert_eq!(
            headers[header::CONTENT_TYPE],
            "application/vnd.apple.mpegurl"
        );
        assert!(!headers.contains_key(header::CONTENT_LENGTH));
        let gz = gz.bytes().await.unwrap();
        assert!(gz.len() * 9 < plain.len(), "{name}: {}", gz.len());
        assert_eq!(gunzip(&gz), plain, "{name}");

        let br = h.get(&path, "gzip, deflate, br, zstd").await;
        assert_eq!(encoding(&br).as_deref(), Some("br"), "{name}");
        assert!(br.bytes().await.unwrap().len() * 9 < plain.len());
    }

    let head = h
        .raw
        .head(format!(
            "{}{}",
            h.base,
            proxied(&format!("{up}/typed.m3u8"))
        ))
        .header(header::ACCEPT_ENCODING, "gzip")
        .send()
        .await
        .unwrap();
    assert_eq!(head.status(), 200);
    assert!(head.bytes().await.unwrap().is_empty());
}

#[tokio::test]
async fn proxied_media_is_never_compressed() {
    let h = start().await;
    let up = stream_server().await;
    let seg = proxied(&format!("{up}/seg.ts"));
    let r = h.get(&seg, "gzip, br").await;
    assert_eq!(encoding(&r), None);
    assert_eq!(r.headers()[header::CONTENT_LENGTH], "4000");
    assert_eq!(r.headers()[header::ETAG], "\"v1\"");
    assert!(!r.headers().contains_key(header::VARY));
    assert_eq!(r.bytes().await.unwrap().len(), 4000);

    let r = h
        .raw
        .get(format!("{}{seg}", h.base))
        .header(header::ACCEPT_ENCODING, "gzip, br")
        .header(header::RANGE, "bytes=0-1999")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 206);
    assert_eq!(encoding(&r), None);
    assert_eq!(r.headers()[header::CONTENT_LENGTH], "2000");
    assert_eq!(r.bytes().await.unwrap().len(), 2000);

    // A live stream never ends: its first bytes come through as they arrive.
    let mut r = h.get(&proxied(&format!("{up}/live.ts")), "gzip, br").await;
    assert_eq!(encoding(&r), None);
    let first = tokio::time::timeout(std::time::Duration::from_secs(5), r.chunk())
        .await
        .expect("the start of a live stream was held back");
    assert_eq!(first.unwrap().unwrap()[0], 0x47);
}

/// A playlist whose upstream drops half way must not reach the player as a
/// complete short one: it would play as a film that ends there.
#[tokio::test]
async fn a_playlist_cut_off_upstream_is_an_error_when_compressed() {
    let h = start().await;
    let up = stream_server().await;
    for accept in ["identity", "gzip", "br"] {
        let r = h.get(&proxied(&format!("{up}/cut.m3u8")), accept).await;
        assert_eq!(r.status(), 200);
        assert_eq!(encoding(&r).is_some(), accept != "identity", "{accept}");
        assert!(r.bytes().await.is_err(), "{accept}");
    }
}

#[tokio::test]
async fn a_compressed_playlist_streams_while_the_upstream_pauses() {
    let h = start().await;
    let up = stream_server().await;
    let mut r = h.get(&proxied(&format!("{up}/stall.m3u8")), "gzip").await;
    assert_eq!(encoding(&r).as_deref(), Some("gzip"));
    let sent = long_playlist().len() / 2;
    let lines = long_playlist()[..sent].matches('\n').count();
    let mut wire = Vec::new();
    let mut text = Vec::new();
    while text.iter().filter(|&&b| b == b'\n').count() < lines {
        let chunk = tokio::time::timeout(std::time::Duration::from_secs(5), r.chunk())
            .await
            .expect("the lines that arrived were held back");
        wire.extend_from_slice(&chunk.unwrap().unwrap());
        text.clear();
        // Fails at the open end; what came before it is decoded.
        let _ = flate2::read::GzDecoder::new(wire.as_slice()).read_to_end(&mut text);
    }
}
