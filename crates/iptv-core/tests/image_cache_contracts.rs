//! `imagecache::fetch_sized_within` applies its wait limit to the upstream
//! fetch only: the server-mode guard check and the cache lookups run first,
//! so an image already on disk is never answered Pending (504), however
//! short the wait. Otherwise a cached poster wall comes back empty whenever
//! the database is busy.

use axum::http::header;
use axum::routing::get;
use axum::Router;
use image::codecs::jpeg::JpegEncoder;
use image::{ImageEncoder, Rgb, RgbImage};
use iptv_core::events::NoopSink;
use iptv_core::http::ServerMode;
use iptv_core::imagecache;
use iptv_core::AppState;
use std::sync::Arc;
use std::time::{Duration, Instant};

/// How long every database connection stays busy around a zero-wait call.
const HOLD: Duration = Duration::from_millis(300);
/// A source id without a row: in server mode the guard check reads it.
const SOURCE: Option<&str> = Some("src");

/// The URL of a 600x900 JPEG poster on a loopback host.
async fn spawn_poster_host() -> String {
    let img = RgbImage::from_fn(600, 900, |x, y| Rgb([x as u8, y as u8, (x ^ y) as u8]));
    let mut body = Vec::new();
    JpegEncoder::new_with_quality(&mut body, 90)
        .write_image(img.as_raw(), 600, 900, image::ExtendedColorType::Rgb8)
        .unwrap();
    let app = Router::new().route(
        "/poster.jpg",
        get(move || {
            let body = body.clone();
            async move { ([(header::CONTENT_TYPE, "image/jpeg")], body) }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/poster.jpg", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

/// Keeps every database connection of `state` busy for `hold`.
fn hold_database(state: &AppState, hold: Duration) {
    let held: Vec<_> = (0..state.db.max_size())
        .map(|_| state.db.get_timeout(Duration::from_secs(10)).unwrap())
        .collect();
    std::thread::spawn(move || {
        std::thread::sleep(hold);
        drop(held);
    });
}

/// Caches the poster, plain and resized, then asks for both with a zero
/// wait while the database is busy: each call waits for it and is a hit.
async fn cached_poster_is_a_hit_with_a_zero_wait(server_mode: bool) {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    if server_mode {
        // The host is on loopback: private targets must be allowed.
        ServerMode::install(&state, true).expect("server mode installed");
    }
    let url = spawn_poster_host().await;
    for width in [None, Some(200)] {
        imagecache::fetch_sized(&state, &url, SOURCE, width)
            .await
            .unwrap_or_else(|e| panic!("{width:?} stored: {e:?}"));
    }
    // Commits the stored rows: from here a lookup reads the database.
    imagecache::stats(&state).await.unwrap();
    for width in [None, Some(200)] {
        hold_database(&state, HOLD);
        let asked_at = Instant::now();
        let image =
            imagecache::fetch_sized_within(&state, &url, SOURCE, width, Some(Duration::ZERO))
                .await
                .unwrap_or_else(|e| panic!("{width:?} is cached, yet: {e:?}"));
        assert!(image.hit, "{width:?} served from disk");
        assert!(
            asked_at.elapsed() >= HOLD / 2,
            "{width:?}: the call waited for the busy database"
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cached_image_is_never_pending_even_with_a_zero_wait() {
    cached_poster_is_a_hit_with_a_zero_wait(false).await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cached_image_is_never_pending_in_server_mode_either() {
    cached_poster_is_a_hit_with_a_zero_wait(true).await;
}
