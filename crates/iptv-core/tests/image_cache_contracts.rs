//! `imagecache::fetch_sized_within`'s wait limit covers only the upstream
//! fetch. A poster wall asks with a short wait so one slow host cannot hold
//! up the page; an image already on disk must still be served, never
//! answered "still being fetched" (504), or a cached wall would come back
//! empty whenever the wait is short. The server-mode guard check and the
//! cache lookups run before the limit starts, so a lookup that has to wait
//! for a busy database still answers with the cached image.

use axum::extract::{Request, State};
use axum::http::header;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use image::codecs::jpeg::JpegEncoder;
use image::codecs::png::PngEncoder;
use image::{ImageEncoder, Rgb, RgbImage, Rgba, RgbaImage};
use iptv_core::events::NoopSink;
use iptv_core::http::ServerMode;
use iptv_core::imagecache::{self, CachedImage, ImageErrorKind};
use iptv_core::AppState;
use parking_lot::Mutex;
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// A width hint the poster is resized for and the logo is too small for.
const WIDTH: u32 = 200;

/// How long every database connection stays busy around a zero-wait lookup.
const HOLD: Duration = Duration::from_millis(300);

async fn new_state(dir: &Path) -> Arc<AppState> {
    AppState::new(dir.to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap()
}

/// A 600x900 JPEG poster: a width hint stores a smaller copy of it.
fn poster_jpeg() -> Vec<u8> {
    let img = RgbImage::from_fn(600, 900, |x, y| {
        Rgb([
            (x * 255 / 600) as u8,
            (y * 255 / 900) as u8,
            ((x ^ y) % 256) as u8,
        ])
    });
    let mut out = Vec::new();
    JpegEncoder::new_with_quality(&mut out, 90)
        .write_image(img.as_raw(), 600, 900, image::ExtendedColorType::Rgb8)
        .unwrap();
    out
}

/// A 100 px PNG logo: a width hint above it serves the original.
fn logo_png() -> Vec<u8> {
    let img = RgbaImage::from_fn(100, 100, |x, y| {
        Rgba([(x * 2) as u8, (y * 2) as u8, 90, 255])
    });
    let mut out = Vec::new();
    PngEncoder::new(&mut out)
        .write_image(img.as_raw(), 100, 100, image::ExtendedColorType::Rgba8)
        .unwrap();
    out
}

type Hits = Arc<Mutex<HashMap<String, usize>>>;

struct Stub {
    base: String,
    hits: Hits,
}

impl Stub {
    fn url(&self, path: &str) -> String {
        format!("{}{path}", self.base)
    }

    fn hits(&self, path: &str) -> usize {
        self.hits.lock().get(path).copied().unwrap_or(0)
    }
}

async fn count(State(hits): State<Hits>, req: Request, next: axum::middleware::Next) -> Response {
    *hits.lock().entry(req.uri().path().to_owned()).or_default() += 1;
    next.run(req).await
}

/// An image host on loopback: `/poster.jpg`, `/logo.png`, and `/slow.png`,
/// which answers after 500 ms.
async fn spawn_stub() -> Stub {
    let hits: Hits = Arc::default();
    let poster = poster_jpeg();
    let logo = logo_png();
    let slow = logo.clone();
    let app = Router::new()
        .route(
            "/poster.jpg",
            get(move || {
                let body = poster.clone();
                async move { ([(header::CONTENT_TYPE, "image/jpeg")], body).into_response() }
            }),
        )
        .route(
            "/logo.png",
            get(move || {
                let body = logo.clone();
                async move { ([(header::CONTENT_TYPE, "image/png")], body).into_response() }
            }),
        )
        .route(
            "/slow.png",
            get(move || {
                let body = slow.clone();
                async move {
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    ([(header::CONTENT_TYPE, "image/png")], body).into_response()
                }
            }),
        )
        .layer(axum::middleware::from_fn_with_state(hits.clone(), count));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Stub {
        base: format!("http://127.0.0.1:{port}"),
        hits,
    }
}

/// `fetch_sized_within` with no wait at all.
async fn at_once(
    state: &Arc<AppState>,
    url: &str,
    width: Option<u32>,
) -> Result<CachedImage, imagecache::ImageError> {
    imagecache::fetch_sized_within(state, url, None, width, Some(Duration::ZERO)).await
}

/// Keeps every database connection of `state` busy for `hold`, so a cache
/// lookup that reads the index has to wait for one.
fn hold_database(state: &AppState, hold: Duration) {
    let held: Vec<_> = (0..state.db.max_size())
        .map(|_| {
            state
                .db
                .get_timeout(Duration::from_secs(10))
                .expect("an idle connection")
        })
        .collect();
    std::thread::spawn(move || {
        std::thread::sleep(hold);
        drop(held);
    });
}

/// Caches the original and a sized copy of the poster and the logo (whose
/// sized request keeps the original), then asks for each with a zero wait
/// while the database is busy: every one waits for the index and is a hit,
/// and the host is not asked again.
async fn cached_images_are_served_with_a_zero_wait(state: &Arc<AppState>, stub: &Stub) {
    let poster = stub.url("/poster.jpg");
    let logo = stub.url("/logo.png");
    for (url, width) in [
        (&poster, None),
        (&poster, Some(WIDTH)),
        (&logo, None),
        (&logo, Some(WIDTH)),
    ] {
        imagecache::fetch_sized(state, url, None, width)
            .await
            .unwrap_or_else(|e| panic!("{url} {width:?} stored: {e:?}"));
    }
    // Commits the stored rows: from here a lookup reads the index.
    imagecache::stats(state).await.unwrap();
    let asked = (stub.hits("/poster.jpg"), stub.hits("/logo.png"));
    for (url, width) in [
        (&poster, None),
        (&poster, Some(WIDTH)),
        (&logo, None),
        (&logo, Some(WIDTH)),
    ] {
        hold_database(state, HOLD);
        let asked_at = Instant::now();
        let image = at_once(state, url, width)
            .await
            .unwrap_or_else(|e| panic!("{url} {width:?} is cached, yet: {e:?}"));
        assert!(image.hit, "{url} {width:?} served from disk");
        assert!(
            asked_at.elapsed() >= HOLD / 2,
            "{url} {width:?}: the lookup waited for the busy database"
        );
    }
    assert_eq!(
        (stub.hits("/poster.jpg"), stub.hits("/logo.png")),
        asked,
        "no upstream request"
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cached_image_is_never_pending_even_with_a_zero_wait() {
    let stub = spawn_stub().await;
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path()).await;
    cached_images_are_served_with_a_zero_wait(&state, &stub).await;

    // The wait is real: a miss on a slow host is answered Pending at once,
    // the fetch goes on, and the stored image is then a zero-wait hit.
    let slow = stub.url("/slow.png");
    let err = at_once(&state, &slow, None)
        .await
        .expect_err("a slow miss is not waited for");
    assert_eq!(err.kind, ImageErrorKind::Pending, "{err:?}");
    imagecache::fetch(&state, &slow, None).await.unwrap();
    assert!(at_once(&state, &slow, None).await.unwrap().hit);
    assert_eq!(stub.hits("/slow.png"), 1, "one fetch for the three calls");
}

/// In server mode the guard check runs first, outside the wait limit too.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cached_image_is_never_pending_in_server_mode_either() {
    let stub = spawn_stub().await;
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path()).await;
    // The stub is on loopback: private targets must be allowed to reach it.
    ServerMode::install(&state, true).expect("server mode installed");
    cached_images_are_served_with_a_zero_wait(&state, &stub).await;
}
