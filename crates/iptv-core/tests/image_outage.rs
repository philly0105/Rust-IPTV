//! Pictures come back soon after their host had a short outage, and a host
//! that stays down is hardly asked meanwhile (`imagecache/failures.rs`). The
//! first delay is shortened for this whole test binary.

use axum::body::Body;
use axum::extract::State;
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use iptv_core::events::NoopSink;
use iptv_core::imagecache::{self, ImageErrorKind};
use iptv_core::state::AppState;
use std::sync::atomic::{AtomicU8, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Stands in for the 30 s before the first try.
const FIRST: Duration = Duration::from_millis(400);
const POSTERS: usize = 12;

const UP: u8 = 0;
/// The body breaks off after its first bytes.
const CUT: u8 = 1;
const UNAVAILABLE: u8 = 2;
const MISSING: u8 = 3;
const FORBIDDEN: u8 = 4;
/// One image that always fails, not an outage.
const ERROR: u8 = 5;
const BAD_GATEWAY: u8 = 6;
const GATEWAY_TIMEOUT: u8 = 7;

#[derive(Clone, Default)]
struct Host {
    mode: Arc<AtomicU8>,
    hits: Arc<AtomicUsize>,
}

impl Host {
    fn set(&self, mode: u8) {
        self.mode.store(mode, Ordering::SeqCst);
    }

    fn hits(&self) -> usize {
        self.hits.load(Ordering::SeqCst)
    }
}

fn png() -> Vec<u8> {
    let mut body = b"\x89PNG\r\n\x1a\n".to_vec();
    body.resize(1000, 0);
    body
}

async fn poster(State(host): State<Host>) -> Response {
    host.hits.fetch_add(1, Ordering::SeqCst);
    // Long enough for the other requests to find a try under way.
    tokio::time::sleep(Duration::from_millis(50)).await;
    match host.mode.load(Ordering::SeqCst) {
        UP => ([(header::CONTENT_TYPE, "image/png")], png()).into_response(),
        CUT => {
            let chunks = [
                Ok(bytes::Bytes::from(png())),
                Err(std::io::Error::other("cut")),
            ];
            Response::builder()
                .header(header::CONTENT_TYPE, "image/png")
                .header(header::CONTENT_LENGTH, 5000)
                .body(Body::from_stream(futures::stream::iter(chunks)))
                .unwrap()
        }
        UNAVAILABLE => StatusCode::SERVICE_UNAVAILABLE.into_response(),
        MISSING => StatusCode::NOT_FOUND.into_response(),
        ERROR => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
        BAD_GATEWAY => StatusCode::BAD_GATEWAY.into_response(),
        GATEWAY_TIMEOUT => StatusCode::GATEWAY_TIMEOUT.into_response(),
        _ => StatusCode::FORBIDDEN.into_response(),
    }
}

struct Setup {
    host: Host,
    base: String,
    state: Arc<AppState>,
    _dir: tempfile::TempDir,
}

async fn setup() -> Setup {
    imagecache::set_retry_first_for_tests(FIRST);
    let host = Host::default();
    let app = Router::new()
        .route("/{name}", get(poster))
        .with_state(host.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), true)
        .await
        .unwrap();
    Setup {
        host,
        base,
        state,
        _dir: dir,
    }
}

impl Setup {
    /// Asks for the whole wall at once; the kinds of the failures.
    async fn wall(&self) -> Vec<Option<ImageErrorKind>> {
        futures::future::join_all((0..POSTERS).map(|i| async move {
            let url = format!("{}/p{i}.png", self.base);
            imagecache::fetch(&self.state, &url, None)
                .await
                .err()
                .map(|e| e.kind)
        }))
        .await
    }
}

#[tokio::test]
async fn a_wall_comes_back_soon_after_a_short_outage() {
    for mode in [CUT, BAD_GATEWAY, UNAVAILABLE, GATEWAY_TIMEOUT] {
        let s = setup().await;
        s.host.set(mode);
        assert_eq!(s.wall().await, [Some(ImageErrorKind::Broken); POSTERS]);
        assert_eq!(s.host.hits(), POSTERS);
        s.host.set(UP);
        // Not at once: scrolling must not ask again and again.
        assert_eq!(s.wall().await, [Some(ImageErrorKind::Broken); POSTERS]);
        assert_eq!(s.host.hits(), POSTERS);
        tokio::time::sleep(FIRST).await;
        // All in one go: the posters wait for the one that tries the host.
        assert_eq!(s.wall().await, [None; POSTERS]);
        assert_eq!(s.host.hits(), POSTERS * 2);
    }
}

#[tokio::test]
async fn a_host_that_stays_down_gets_one_request_per_growing_delay() {
    for mode in [CUT, UNAVAILABLE] {
        let s = setup().await;
        s.host.set(mode);
        s.wall().await;
        let start = Instant::now();
        // Up to the third try (1 + 2 + 4 delays) and before the fourth (+ 8).
        while start.elapsed() < FIRST * 9 {
            let failed = s.wall().await;
            assert!(failed.iter().all(Option::is_some));
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        let tries = s.host.hits() - POSTERS;
        assert!((2..=3).contains(&tries), "{tries} tries");
    }
}

#[tokio::test]
async fn a_missing_forbidden_or_failing_image_is_asked_for_once() {
    for (mode, kind) in [
        (MISSING, ImageErrorKind::NotFound),
        (FORBIDDEN, ImageErrorKind::Upstream),
        (ERROR, ImageErrorKind::Upstream),
    ] {
        let s = setup().await;
        s.host.set(mode);
        assert_eq!(s.wall().await, [Some(kind); POSTERS]);
        s.host.set(UP);
        tokio::time::sleep(FIRST * 2).await;
        assert_eq!(s.wall().await, [Some(kind); POSTERS]);
        assert_eq!(s.host.hits(), POSTERS);
    }
}
