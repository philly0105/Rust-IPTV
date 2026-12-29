//! The segmented engine against `dl_panel` (spec 3.9): the split on the
//! first `206`, the per-file connection cap, overlap checks on a file
//! without validators, sidecar v1 and v2 resumes, redirect pinning with a
//! token that expires, reopening a slow connection on the host's next
//! address, and the once-a-second breakdown. Then the review's findings:
//! spread runs never stitch two copies or use a copy that changed, probes
//! and mirrors follow the settings live, a dead address is not a refusal,
//! and the mirror search runs again.

mod dl_panel;

use dl_panel::{
    add_movie, add_xtream_source, movie_ref, Panel, PanelOptions, Redirect, Validators, Variant,
};
use iptv_core::downloads::{mirrors, shared};
use iptv_core::model::{CopyRef, Download, DownloadStatus};
use iptv_core::rpc::RpcRouter;
use iptv_core::{AppState, BroadcastSink};
use serde_json::{json, Value};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(90);
const MIB: u64 = 1024 * 1024;

struct Ctx {
    state: Arc<AppState>,
    router: RpcRouter,
    events: parking_lot::Mutex<tokio::sync::broadcast::Receiver<iptv_core::AppEvent>>,
    _tmp: tempfile::TempDir,
}

async fn ctx() -> Ctx {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, events) = BroadcastSink::channel(65_536);
    let state = AppState::new(tmp.path().join("data"), Arc::new(sink), false)
        .await
        .unwrap();
    iptv_core::downloads::init(state.clone()).await.unwrap();
    let mut router = RpcRouter::new();
    iptv_core::downloads::rpc::register(&mut router);
    Ctx {
        _tmp: tmp,
        state,
        router,
        events: parking_lot::Mutex::new(events),
    }
}

impl Ctx {
    async fn ok(&self, cmd: &str, args: Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args)
            .await
            .unwrap_or_else(|e| panic!("{cmd} failed: {e}"))
    }

    async fn start(&self, url: &str) -> Download {
        let v = self
            .ok(
                "downloads.start",
                json!({
                    "ref": {"sourceId": "src", "contentType": "movie", "itemId": "1"},
                    "title": "Movie",
                    "url": url,
                }),
            )
            .await;
        serde_json::from_value(v).unwrap()
    }

    async fn get(&self, id: i64) -> Download {
        serde_json::from_value(self.ok("downloads.get", json!({"id": id})).await).unwrap()
    }

    async fn wait_until(&self, id: i64, what: &str, done: impl Fn(&Download) -> bool) -> Download {
        let deadline = Instant::now() + WAIT;
        loop {
            let d = self.get(id).await;
            if done(&d) {
                return d;
            }
            assert!(
                Instant::now() < deadline,
                "download {id} never {what}: {:?} {:?} {:?}",
                d.status,
                d.connections,
                d.error_message
            );
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }

    async fn completed(&self, id: i64) -> PathBuf {
        let d = self
            .wait_until(id, "completed", |d| {
                d.status == DownloadStatus::Completed || d.status == DownloadStatus::Failed
            })
            .await;
        assert_eq!(d.status, DownloadStatus::Completed, "{:?}", d.error_message);
        PathBuf::from(d.file_path.unwrap())
    }

    async fn pause(&self, id: i64) -> PathBuf {
        self.ok("downloads.pause", json!({"id": id})).await;
        let d = self
            .wait_until(id, "paused", |d| d.status == DownloadStatus::Paused)
            .await;
        PathBuf::from(format!("{}.part", d.file_path.unwrap()))
    }

    /// Caches an account status allowing `n` connections for `src`.
    async fn limit(&self, n: i64) {
        iptv_core::account::record(
            &self.state,
            iptv_core::account::AccountStatus {
                source_id: "src".into(),
                kind: iptv_core::model::SourceKind::Xtream,
                status: None,
                exp_date: None,
                is_trial: false,
                active_cons: Some(0),
                max_connections: Some(n),
                checked_at: "2026-10-22T00:00:00Z".into(),
                error: None,
            },
        )
        .await;
    }

    fn drain_events(&self) {
        let mut events = self.events.lock();
        while matches!(
            events.try_recv(),
            Ok(_) | Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_))
        ) {}
    }

    /// Events of `kind` for download `id` received within `d`.
    async fn collect(&self, kind: &str, id: i64, d: Duration) -> Vec<Value> {
        let deadline = Instant::now() + d;
        let mut out = Vec::new();
        while Instant::now() < deadline {
            let got = self.events.lock().try_recv();
            match got {
                Ok(ev) if ev.kind == kind && ev.payload["id"] == id => out.push(ev.payload),
                Ok(_) | Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => {}
                Err(_) => tokio::time::sleep(Duration::from_millis(5)).await,
            }
        }
        out
    }

    /// Bytes of the next `downloads.progress` event of `id`.
    async fn next_progress(&self, id: i64) -> i64 {
        let deadline = Instant::now() + WAIT;
        loop {
            assert!(Instant::now() < deadline, "no progress for {id}");
            let got = self.events.lock().try_recv();
            match got {
                Ok(ev) if ev.kind == "downloads.progress" && ev.payload["id"] == id => {
                    return ev.payload["bytesDownloaded"].as_i64().unwrap();
                }
                Ok(_) | Err(tokio::sync::broadcast::error::TryRecvError::Lagged(_)) => {}
                Err(_) => tokio::time::sleep(Duration::from_millis(5)).await,
            }
        }
    }
}

fn sidecar(part: &Path) -> PathBuf {
    PathBuf::from(format!("{}.ranges", part.display()))
}

fn read_json(p: &Path) -> Value {
    serde_json::from_slice(&std::fs::read(p).unwrap()).unwrap()
}

async fn until(what: &str, f: impl Fn() -> bool) {
    let deadline = Instant::now() + WAIT;
    while !f() {
        assert!(Instant::now() < deadline, "never {what}");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_first_206_splits_the_file_at_once() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(11).await;
    let size = 32 * MIB;
    panel.file(1, size, 2048);
    let started = Instant::now();
    let d = c.start(&panel.url(1)).await;
    until("asked for a second range", || panel.log().len() >= 2).await;
    // The 1 s single-stream check would come later.
    assert!(
        started.elapsed() < Duration::from_millis(900),
        "split after {:?}",
        started.elapsed()
    );
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_never_takes_more_than_eight_connections() {
    let c = ctx().await;
    // Nine free connections, but one file uses at most eight.
    c.limit(10).await;
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_millis(600), Duration::from_secs(60));
    let panel = Panel::spawn(12).await;
    let size = 128 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    let path = c.completed(d.id).await;
    assert_eq!(panel.peak(), 8, "the ramp reaches the cap and stops there");
    dl_panel::is_exact(1, size, &path).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn most_connections_per_download_caps_a_file() {
    let c = ctx().await;
    c.limit(10).await;
    c.state.settings.write().download_max_connections = 3;
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_millis(300), Duration::from_secs(60));
    let panel = Panel::spawn(13).await;
    let size = 48 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    let path = c.completed(d.id).await;
    assert_eq!(panel.peak(), 3);
    dl_panel::is_exact(1, size, &path).unwrap();
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_file_without_validators_that_changes_mid_download_is_never_stitched() {
    let c = ctx().await;
    // One connection for the download at first.
    c.limit(2).await;
    let panel = Panel::with(PanelOptions {
        seed: 14,
        validators: Validators::None,
        ..PanelOptions::default()
    })
    .await;
    let size = 24 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    c.wait_until(d.id, "made progress", |d| d.bytes_downloaded > MIB as i64)
        .await;
    // The provider replaces the file: new requests get the new bytes. Then
    // a second connection frees up, and the open stream is split.
    panel.file_variant(1, size, 2048, Variant::Differs);
    c.limit(3).await;
    let path = c.completed(d.id).await;
    // The overlap check caught the change: the file restarted on one
    // connection and holds the new version only.
    let got = std::fs::read(&path).unwrap();
    assert_eq!(got.len() as u64, size);
    let want = dl_panel::variant_content(1, Variant::Differs, size, 0, size as usize);
    assert!(got == want, "the file mixes two versions");
    assert!(panel.log().len() >= 3, "{:?}", panel.log());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_version_1_sidecar_resumes_every_segment() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(15).await;
    let size = 24 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    until("split", || panel.log().len() >= 2).await;
    c.wait_until(d.id, "made progress", |d| {
        d.bytes_downloaded > 2 * MIB as i64
    })
    .await;
    let part = c.pause(d.id).await;
    // Rewrite the sidecar the way older builds wrote it.
    let v2 = read_json(&sidecar(&part));
    assert_eq!(v2["version"], 2);
    let segments: Vec<Value> = v2["segments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| json!({"start": s["start"], "end": s["end"], "pos": s["pos"]}))
        .collect();
    let done: i64 = segments
        .iter()
        .map(|s| s["pos"].as_i64().unwrap() - s["start"].as_i64().unwrap())
        .sum();
    let v1 = json!({
        "total": v2["total"],
        "validator": v2["sources"][0]["validator"],
        "segments": segments,
    });
    std::fs::write(sidecar(&part), serde_json::to_vec(&v1).unwrap()).unwrap();
    let before = panel.log().len();
    c.drain_events();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    assert_eq!(c.next_progress(d.id).await, done, "resumed where it was");
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    assert!(
        panel.log()[before..]
            .iter()
            .all(|l| l.range.is_some_and(|r| r.0 > 0)),
        "never a restart from zero: {:?}",
        &panel.log()[before..]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn bytes_another_source_wrote_are_compared_before_the_file_completes() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(16).await;
    let size = 24 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    until("split", || panel.log().len() >= 2).await;
    c.wait_until(d.id, "made progress", |d| {
        d.bytes_downloaded > 4 * MIB as i64
    })
    .await;
    let part = c.pause(d.id).await;
    // Plant a mirror of an earlier run as the source of the second
    // segment's bytes (unchecked).
    let mut v2 = read_json(&sidecar(&part));
    v2["sources"].as_array_mut().unwrap().push(json!({
        "copy": {"ref": {"sourceId": "other", "contentType": "movie", "itemId": "9"}},
        "validator": null,
    }));
    let segs = v2["segments"].as_array_mut().unwrap();
    let k = segs
        .iter()
        .position(|s| s["start"].as_i64().unwrap() > 0 && s["pos"] != s["start"])
        .expect("a second segment with bytes");
    segs[k]["src"] = json!(1);
    segs[k]["checked"] = json!(false);
    let (start, pos) = (
        segs[k]["start"].as_u64().unwrap(),
        segs[k]["pos"].as_u64().unwrap(),
    );
    std::fs::write(sidecar(&part), serde_json::to_vec(&v2).unwrap()).unwrap();
    let before = panel.log().len();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    // The authority fetched 64 KiB of the planted bytes to compare them.
    let checked = panel.log()[before..].iter().any(|l| {
        l.range
            .is_some_and(|(a, b)| a >= start && a < pos && b == Some(a + 64 * 1024 - 1))
    });
    assert!(
        checked,
        "no check of {start}..{pos}: {:?}",
        &panel.log()[before..]
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn segment_requests_follow_the_redirect_and_ask_again_when_its_token_expires() {
    let c = ctx().await;
    c.limit(4).await;
    let panel = Panel::with(PanelOptions {
        seed: 17,
        redirect: Some(Redirect::SameHost {
            token_ttl: Duration::from_millis(500),
        }),
        ..PanelOptions::default()
    })
    .await;
    let size = 32 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.movie_url(1)).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    let log = panel.log();
    assert!(
        log.iter()
            .any(|l| l.route == "edge" && l.range.is_some_and(|r| r.0 > 0)),
        "segments went to the redirect target: {log:?}"
    );
    assert!(panel.expired() >= 1, "a token expired: {log:?}");
    // The expired token cost a retry, not a connection.
    assert!(panel.peak() >= 3, "peak {}", panel.peak());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_slow_connection_is_reopened_on_the_hosts_next_address() {
    let c = ctx().await;
    // Two connections: the open answer and one segment.
    c.limit(3).await;
    let panel = Panel::spawn(18).await;
    let second = IpAddr::V4(Ipv4Addr::new(127, 0, 0, 2));
    if let Err(e) = panel.listen_also(second).await {
        eprintln!("skipped: 127.0.0.2 cannot be bound here ({e})");
        return;
    }
    let port = panel.port();
    iptv_core::http::set_dns_override(
        &c.state,
        "localhost",
        vec![
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
            SocketAddr::new(second, port),
        ],
    );
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_secs(1), Duration::from_millis(500));
    let size = 32 * MIB;
    panel.file(1, size, 2048);
    // The open answer is fast and the segment's is slow.
    let head = panel.hold_next_head();
    let d = c.start(&format!("http://localhost:{port}/f/1")).await;
    head.held().await;
    panel.set_speed(1, 64);
    head.release();
    until("split", || panel.log().len() >= 2).await;
    panel.set_speed(1, 2048);
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    assert!(
        panel.requests_on(second) >= 1,
        "the slow connection reopened on 127.0.0.2: {:?}",
        panel.log()
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_split_transfer_publishes_its_breakdown_once_a_second() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(19).await;
    let size = 48 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    until("split", || panel.log().len() >= 2).await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    c.drain_events();
    let stats = c
        .collect("downloads.stats", d.id, Duration::from_millis(3500))
        .await;
    assert!(
        (2..=5).contains(&stats.len()),
        "{} breakdowns in 3.5 s",
        stats.len()
    );
    let last = stats.last().unwrap();
    assert_eq!(last["sources"][0]["role"], "primary");
    assert_eq!(last["sources"][0]["sourceId"], "src");
    assert_eq!(last["connections"].as_array().unwrap().len(), 2, "{last}");
    assert!(last["bytesPerSecond"].as_i64().unwrap() > 0, "{last}");
    let progress = c
        .collect("downloads.progress", d.id, Duration::from_millis(600))
        .await;
    assert!(
        progress.iter().any(|p| p["connections"] == 2),
        "{progress:?}"
    );
    let rpc = c.ok("downloads.stats", json!({"id": d.id})).await;
    assert_eq!(rpc["id"], d.id);
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
}

// Review round 1 (amendment A8): spread runs, live settings, dead
// addresses and the mirror search.

/// A context with the Xtream module, for sources with a catalog.
async fn xctx() -> Ctx {
    let c = ctx().await;
    iptv_core::xtream::init(c.state.clone()).await.unwrap();
    c
}

impl Ctx {
    async fn start_movie(&self, source: &str, file: u32, url: &str) -> Download {
        let v = self
            .ok(
                "downloads.start",
                json!({
                    "ref": {"sourceId": source, "contentType": "movie", "itemId": file.to_string()},
                    "title": format!("Movie {file}"),
                    "url": url,
                }),
            )
            .await;
        serde_json::from_value(v).unwrap()
    }

    /// Panels `a` and `b` with movie 1 under the same title, verified
    /// identical (three samples) for the copy on `a`. Returns both sources
    /// and the copy on `a`.
    async fn copies(&self, a: &Panel, b: &Panel, tag: &str) -> (String, String, CopyRef) {
        let sa = add_xtream_source(&self.state, &format!("{tag}-a"), a).await;
        let sb = add_xtream_source(&self.state, &format!("{tag}-b"), b).await;
        for s in [&sa, &sb] {
            add_movie(&self.state, s, 1, "Two Copies (2022)", Some(2022), "mp4").await;
        }
        self.state.settings.write().download_probe_disabled = vec![sa.clone(), sb.clone()];
        let own = CopyRef::new(movie_ref(&sa, 1), None);
        let ep = shared::resolve(&self.state, &own).await.unwrap();
        let fp = mirrors::fingerprint(&self.state, &ep).await.unwrap();
        let (k, f) = (own.clone(), fp.clone());
        self.state
            .db_call(move |c| mirrors::store_fingerprint(c, &k, &f))
            .await
            .unwrap();
        let mgr = iptv_core::downloads::manager::manager(&self.state);
        let found = mirrors::identical_copies(&self.state, &mgr, &own, &fp, &[]).await;
        assert_eq!(found.len(), 1, "the copy on b is verified identical");
        (sa, sb, own)
    }

    async fn identical(&self, own: &CopyRef) -> Vec<CopyRef> {
        let o = own.clone();
        self.state
            .db_call(move |c| mirrors::cached_identical(c, &o))
            .await
            .unwrap()
    }
}

/// The file at `path` is one copy of file 1 throughout: the canonical one
/// or `variant`, never parts of both.
fn one_copy(path: &Path, size: u64, variant: Variant) -> Result<(), String> {
    let Err(e) = dl_panel::is_exact(1, size, path) else {
        return Ok(());
    };
    let got = std::fs::read(path).unwrap();
    if got == dl_panel::variant_content(1, variant, size, 0, size as usize) {
        return Ok(());
    }
    Err(e)
}

/// The row's `.part` was written on A in one stream (no sidecar). A plays
/// and the row is spread to B, whose copy matched the samples of A but
/// differs elsewhere: bytes from B never continue those from A.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_plain_part_is_never_continued_on_a_spread_copy() {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(40).await, Panel::spawn(41).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
        p.set_validators(Validators::None);
    }
    a.file(1, size, 4 * 1024);
    b.file_variant(1, size, 4 * 1024, Variant::DiffersOutsideSamples);
    let (sa, _sb, _) = c.copies(&a, &b, "plain").await;
    let seen = b.log().len();
    c.state.settings.write().download_single_connection = vec![sa.clone()];
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "reached 12 MiB on A", |d| {
        d.bytes_downloaded >= 12 * MIB as i64
    })
    .await;
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    // Spread to B, or kept waiting for A: either way A frees up later.
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline && b.log().iter().all(|l| l.route != "movie") {
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    tokio::time::sleep(Duration::from_secs(2)).await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    let path = c.completed(d.id).await;
    one_copy(&path, size, Variant::DiffersOutsideSamples).unwrap();
    // The row never moved: its `.part` has no sidecar.
    let served: Vec<_> = b.log()[seen..]
        .iter()
        .filter(|l| l.file == 1)
        .cloned()
        .collect();
    assert!(served.is_empty(), "B served the movie: {served:?}");
}

/// The reverse: a run spread to B streams on one connection, then the row
/// goes home to A. The bytes from B are compared with A before they count.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_single_stream_is_compared_when_the_row_goes_home() {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(42).await, Panel::spawn(43).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
        p.set_validators(Validators::None);
    }
    a.file(1, size, 4 * 1024);
    b.file_variant(1, size, 4 * 1024, Variant::DiffersOutsideSamples);
    let (sa, sb, _) = c.copies(&a, &b, "home").await;
    c.state.settings.write().download_single_connection = vec![sb.clone()];
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "reached 12 MiB on B", |d| {
        d.served_by.as_deref() == Some(sb.as_str()) && d.bytes_downloaded >= 12 * MIB as i64
    })
    .await;
    // Playback moves to B: the row yields there, and A is free.
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sb.clone()]).await;
    let path = c.completed(d.id).await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    one_copy(&path, size, Variant::DiffersOutsideSamples).unwrap();
}

/// The file on B changed after the pair was verified. A run spread to B
/// sees another total, drops the verdict of the pair and goes back to the
/// queue; the row ends with the file from A.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_copy_that_changed_since_it_was_verified_is_not_used() {
    let c = xctx().await;
    let (size, grown) = (24 * MIB, 30 * MIB);
    let (a, b) = (Panel::spawn(44).await, Panel::spawn(45).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 8 * 1024);
    b.file(1, size, 8 * 1024);
    let (sa, _sb, own) = c.copies(&a, &b, "changed").await;
    b.file_variant(1, grown, 8 * 1024, Variant::Differs);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    let deadline = Instant::now() + WAIT;
    while !c.identical(&own).await.is_empty() {
        let row = c.get(d.id).await;
        assert_ne!(
            row.status,
            DownloadStatus::Completed,
            "completed from B: {row:?}"
        );
        assert!(Instant::now() < deadline, "the verdict stayed: {row:?}");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
}

/// "Use identical copies" turned off while a mirror serves part of the
/// file: the mirror leaves within a few ticks.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn turning_mirrors_off_drops_a_running_mirror() {
    let c = xctx().await;
    let size = 96 * MIB;
    let (a, b) = (Panel::spawn(46).await, Panel::spawn(47).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 3 * 1024);
    b.file(1, size, 3 * 1024);
    let (sa, _sb, _) = c.copies(&a, &b, "off").await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "used the mirror", |d| d.sources == Some(2))
        .await;
    c.state.settings.write().download_use_mirrors = false;
    tokio::time::sleep(Duration::from_secs(2)).await;
    let row = c.get(d.id).await;
    let before = b.log().len();
    tokio::time::sleep(Duration::from_secs(2)).await;
    let after = b.log().len();
    let open = b.open();
    c.ok("downloads.cancel", json!({"id": d.id})).await;
    assert_ne!(row.sources, Some(2), "{row:?}");
    assert_eq!(before, after, "the mirror still got requests");
    assert_eq!(open, 0, "the mirror still holds a connection");
}

const WEEK: Duration = Duration::from_secs(7 * 24 * 3600);

/// Requests of the probe of a `size`-byte file 1.
fn probe_requests(panel: &Panel, size: u64) -> usize {
    let at = size - 32 * MIB;
    panel
        .log()
        .iter()
        .filter(|l| l.file == 1 && l.range == Some((at, Some(size - 1))))
        .count()
}

/// Waits until a probe learned the limit of `source`.
async fn learned(c: &Ctx, source: &str) {
    let deadline = Instant::now() + WAIT;
    loop {
        let limits = iptv_core::downloads::connection_limits(&c.state)
            .await
            .unwrap();
        if limits
            .iter()
            .any(|l| l.source_id == source && l.learned.is_some())
        {
            return;
        }
        assert!(Instant::now() < deadline, "never probed");
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// A probing transfer of 96 MiB on a new source `source` (one connection
/// reported), and the panel.
async fn probing(c: &Ctx, source: &str, seed: u64) -> (Panel, Download) {
    iptv_core::downloads::set_probe_timing(&c.state, Duration::from_millis(200), WEEK);
    let panel = Panel::with(PanelOptions {
        seed,
        validators: Validators::None,
        ..PanelOptions::default()
    })
    .await;
    panel.set_reported(1);
    panel.set_enforced(1);
    add_xtream_source(&c.state, source, &panel).await;
    panel.file(1, 96 * MIB, 1024);
    add_movie(&c.state, source, 1, "Movie 1", None, "mp4").await;
    let d = c.start_movie(source, 1, &panel.movie_url(1)).await;
    learned(c, source).await;
    (panel, d)
}

/// Pauses the probing transfer once the probe learned the limit, runs
/// `setup`, makes the retest due and resumes: no probe request follows.
async fn no_probe_after_resume(c: &Ctx, source: &str, seed: u64, setup: impl Fn(&Ctx)) {
    let (panel, d) = probing(c, source, seed).await;
    let part = c.pause(d.id).await;
    assert!(sidecar(&part).exists(), "a sidecar after the split");
    let before = probe_requests(&panel, 96 * MIB);
    setup(c);
    iptv_core::downloads::age_connection_limit(&c.state, source, WEEK + Duration::from_secs(60))
        .await
        .unwrap();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    let after = probe_requests(&panel, 96 * MIB);
    c.ok("downloads.cancel", json!({"id": d.id})).await;
    assert_eq!(after, before, "a probe ran: {:?}", panel.log());
}

/// A probe never runs where the transfer may not split: a resumed split
/// file under a global speed cap.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_probe_runs_on_a_resumed_file_under_a_speed_cap() {
    let c = xctx().await;
    no_probe_after_resume(&c, "nr", 48, |c| {
        c.state.settings.write().download_rate_limit_bps = 2 * MIB
    })
    .await;
}

/// The same for a source set to one connection per download.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_probe_runs_on_a_resumed_file_of_a_single_connection_source() {
    let c = xctx().await;
    no_probe_after_resume(&c, "ns", 49, |c| {
        c.state.settings.write().download_single_connection = vec!["ns".into()]
    })
    .await;
}

/// A speed cap set on a running split transfer: the weekly retest that
/// comes due then waits.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn no_probe_runs_in_flight_under_a_per_download_speed_cap() {
    let c = xctx().await;
    let (panel, d) = probing(&c, "nq", 50).await;
    c.ok(
        "downloads.setRateLimit",
        json!({"id": d.id, "bytesPerSecond": 2 * MIB}),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    let before = probe_requests(&panel, 96 * MIB);
    iptv_core::downloads::age_connection_limit(&c.state, "nq", WEEK + Duration::from_secs(60))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_secs(4)).await;
    let after = probe_requests(&panel, 96 * MIB);
    c.ok("downloads.cancel", json!({"id": d.id})).await;
    assert_eq!(after, before, "a probe ran: {:?}", panel.log());
}

/// The second address of the host has nothing listening. A slow
/// connection reopened there goes the usual way instead, and the transfer
/// keeps its connections: a dead address is not the provider refusing one.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_dead_address_is_skipped_and_never_taken_for_a_refusal() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(53).await;
    let port = panel.port();
    iptv_core::http::set_dns_override(
        &c.state,
        "localhost",
        vec![
            SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), port),
            SocketAddr::new(IpAddr::V4(Ipv4Addr::new(127, 0, 0, 2)), port),
        ],
    );
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_secs(1), Duration::from_millis(500));
    let size = 64 * MIB;
    panel.file(1, size, 2048);
    let head = panel.hold_next_head();
    let d = c.start(&format!("http://localhost:{port}/f/1")).await;
    head.held().await;
    panel.set_speed(1, 64);
    head.release();
    until("split", || panel.log().len() >= 2).await;
    // The slow connection is reopened (on the dead address) after about
    // five seconds, and its request goes out after the close grace.
    tokio::time::sleep(Duration::from_secs(4)).await;
    c.drain_events();
    let mut stats = c
        .collect("downloads.stats", d.id, Duration::from_secs(6))
        .await;
    // A breakdown taken while a connection is reopened shows the other one
    // alone: the next ones show both again.
    let two = |s: &Value| s["connections"].as_array().is_some_and(|c| c.len() == 2);
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut both = stats.last().is_some_and(two);
    while !both && Instant::now() < deadline {
        let more = c
            .collect("downloads.stats", d.id, Duration::from_millis(500))
            .await;
        both = more.last().is_some_and(two);
        stats.extend(more);
    }
    panel.set_speed(1, 1024);
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    for s in &stats {
        let notes = s["notes"].as_array().cloned().unwrap_or_default();
        assert!(
            !notes.iter().any(|n| n["kind"] == "oneConnection"),
            "fell to one connection: {notes:?}"
        );
    }
    assert!(both, "one connection never came back: {stats:?}");
}

/// The mirror search runs again while no mirror serves the transfer: B
/// was busy when the transfer started and is free a while later.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn the_mirror_search_runs_again_while_no_mirror_serves() {
    let c = xctx().await;
    let size = 96 * MIB;
    let (a, b) = (Panel::spawn(54).await, Panel::spawn(55).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 512);
    b.file(1, size, 512);
    let sa = add_xtream_source(&c.state, "again-a", &a).await;
    let sb = add_xtream_source(&c.state, "again-b", &b).await;
    for s in [&sa, &sb] {
        add_movie(&c.state, s, 1, "Busy Copy (2021)", Some(2021), "mp4").await;
    }
    c.state.settings.write().download_probe_disabled = vec![sa.clone(), sb.clone()];
    // B plays: the first search cannot verify its copy.
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sb.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "started", |d| d.bytes_downloaded > MIB as i64)
        .await;
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_ne!(c.get(d.id).await.sources, Some(2));
    // B is free, and the verdict that it was busy has run out.
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    mirrors::age_records(&c.state, Duration::from_secs(3 * 3600))
        .await
        .unwrap();
    let deadline = Instant::now() + Duration::from_secs(80);
    loop {
        let row = c.get(d.id).await;
        if row.sources == Some(2) {
            break;
        }
        assert!(Instant::now() < deadline, "no second search: {row:?}");
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    c.ok("downloads.cancel", json!({"id": d.id})).await;
}

/// Breakdowns of `id` over `d` that ran `n` connections.
async fn breakdowns_at(c: &Ctx, id: i64, n: usize, d: Duration) -> Vec<Value> {
    c.collect("downloads.stats", id, d)
        .await
        .into_iter()
        .filter(|s| s["connections"].as_array().map(Vec::len) == Some(n))
        .collect()
}

/// Three accounts that allow one connection each serve one file: every
/// source is at its allowance, and what holds the speed back is each
/// connection's speed, not the row's own account.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn connections_on_several_accounts_are_limited_per_connection() {
    let c = xctx().await;
    let size = 64 * MIB;
    let panels = [
        Panel::spawn(56).await,
        Panel::spawn(57).await,
        Panel::spawn(58).await,
    ];
    let mut sources = Vec::new();
    for (i, p) in panels.iter().enumerate() {
        p.set_reported(1);
        p.set_enforced(1);
        p.file(1, size, 1024);
        let s = add_xtream_source(&c.state, &format!("each-{i}"), p).await;
        add_movie(&c.state, &s, 1, "Each Its Own (2020)", Some(2020), "mp4").await;
        sources.push(s);
    }
    c.state.settings.write().download_probe_disabled = sources.clone();
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_millis(500), Duration::from_millis(500));
    let d = c.start_movie(&sources[0], 1, &panels[0].movie_url(1)).await;
    let deadline = Instant::now() + WAIT;
    let full = loop {
        assert!(Instant::now() < deadline, "never three connections");
        let got = breakdowns_at(&c, d.id, 3, Duration::from_millis(1500)).await;
        if !got.is_empty() {
            break got;
        }
    };
    let more = breakdowns_at(&c, d.id, 3, Duration::from_secs(2)).await;
    for s in full.iter().chain(&more) {
        assert_eq!(s["limiting"]["kind"], "perConnection", "{s}");
    }
    c.ok("downloads.cancel", json!({"id": d.id})).await;
}

/// One account allows three connections, so a download gets two: its
/// account limit is what holds it back.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn one_account_at_its_allowance_is_limited_by_the_account() {
    let c = ctx().await;
    c.limit(3).await;
    let panel = Panel::spawn(59).await;
    let size = 48 * MIB;
    panel.file(1, size, 1024);
    iptv_core::downloads::manager::manager(&c.state)
        .set_ramp_timing(Duration::from_millis(500), Duration::from_millis(500));
    let d = c.start(&panel.url(1)).await;
    until("split", || panel.log().len() >= 2).await;
    let full = breakdowns_at(&c, d.id, 2, Duration::from_secs(3)).await;
    assert!(!full.is_empty(), "no breakdown with two connections");
    for s in &full {
        assert_eq!(s["limiting"]["kind"], "accountLimit", "{s}");
        assert_eq!(s["limiting"]["limit"], 3, "{s}");
    }
    c.ok("downloads.cancel", json!({"id": d.id})).await;
}

// Review round 2: refusals right after a close, probes that end with
// their transfer, extra connections that never open, and a spread run on
// a plain `.part`.

/// Every breakdown of `id` until the row completes; the row must complete.
async fn stats_until_done(c: &Ctx, id: i64) -> Vec<Value> {
    let deadline = Instant::now() + WAIT;
    let mut out = Vec::new();
    loop {
        out.extend(
            c.collect("downloads.stats", id, Duration::from_millis(500))
                .await,
        );
        let d = c.get(id).await;
        match d.status {
            DownloadStatus::Completed => return out,
            DownloadStatus::Failed | DownloadStatus::Canceled => {
                panic!("download {id} ended {:?}: {:?}", d.status, d.error_message)
            }
            _ => {}
        }
        assert!(Instant::now() < deadline, "download {id} never completed");
    }
}

fn one_connection_notes(stats: &[Value]) -> Vec<Value> {
    stats
        .iter()
        .flat_map(|s| s["notes"].as_array().cloned().unwrap_or_default())
        .filter(|n| n["kind"] == "oneConnection")
        .collect()
}

/// Stores a learned limit of `limit` for `source`, due in a week.
async fn learned_limit(c: &Ctx, source: &str, limit: i64, reported: i64) {
    let now = chrono::Utc::now();
    let at =
        |t: chrono::DateTime<chrono::Utc>| t.to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let rec = shared::LimitRecord {
        version: 1,
        limit,
        reported: Some(reported),
        mode: iptv_core::model::ConnectionLimitMode::Refuse,
        probed_at: at(now),
        next_probe_at: at(now + chrono::Duration::days(7)),
        history: Vec::new(),
    };
    let (key, owner) = (shared::limit_key(source), source.to_string());
    assert!(c
        .state
        .db_write(move |conn| shared::write_record(conn, &owner, &key, &rec))
        .await
        .unwrap());
}

/// The connection limits entry of `source`.
async fn limit_of(c: &Ctx, source: &str) -> iptv_core::model::SourceConnectionLimit {
    iptv_core::downloads::connection_limits(&c.state)
        .await
        .unwrap()
        .into_iter()
        .find(|l| l.source_id == source)
        .unwrap()
}

/// Whether a run on `source` alone would probe it now.
fn due(c: &Ctx, source: &str) -> bool {
    let mgr = iptv_core::downloads::manager::manager(&c.state);
    let ctl = iptv_core::downloads::manager::TaskCtl::detached(source);
    iptv_core::downloads::probe::probe_due(&c.state, &mgr, &ctl, source)
}

/// A learned limit of 3 keeps no connection free, and the panel counts a
/// closed body for another 500 ms: a connection reopened at a segment's
/// end is refused, asked for again, and the run keeps its three.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refusal_right_after_a_close_is_the_panel_lagging() {
    let c = xctx().await;
    let panel = Panel::spawn(60).await;
    panel.set_reported(1);
    panel.set_enforced(3);
    panel.set_lag(Duration::from_millis(500));
    let size = 64 * MIB;
    panel.file(1, size, 1024);
    let s = add_xtream_source(&c.state, "lag", &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    learned_limit(&c, &s, 3, 1).await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    let stats = stats_until_done(&c, d.id).await;
    let path = PathBuf::from(c.get(d.id).await.file_path.unwrap());
    dl_panel::is_exact(1, size, &path).unwrap();
    let refused = panel.counts().get("refused").copied().unwrap_or(0);
    assert!(refused >= 1, "the panel's lag never refused a connection");
    let notes = one_connection_notes(&stats);
    assert!(notes.is_empty(), "fell to one connection: {notes:?}");
    assert_eq!(panel.peak(), 3);
}

/// A probe that its transfer's pause stops backs off like any aborted
/// round; forgetting the source's result lifts the backoff.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_probe_stopped_by_a_pause_backs_off_until_its_result_is_forgotten() {
    let c = xctx().await;
    iptv_core::downloads::set_probe_timing(&c.state, Duration::from_secs(5), WEEK);
    let panel = Panel::spawn(61).await;
    panel.set_reported(1);
    panel.file(1, 96 * MIB, 512);
    let s = add_xtream_source(&c.state, "pause", &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    let deadline = Instant::now() + WAIT;
    while !limit_of(&c, &s).await.probing {
        assert!(Instant::now() < deadline, "never probed");
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    c.pause(d.id).await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(!due(&c, &s), "a probe stopped by a pause set no backoff");
    let before = probe_requests(&panel, 96 * MIB);
    c.ok("downloads.resume", json!({"id": d.id})).await;
    tokio::time::sleep(Duration::from_secs(5)).await;
    assert_eq!(
        probe_requests(&panel, 96 * MIB),
        before,
        "probed again after the resume"
    );
    c.pause(d.id).await;
    c.ok("downloads.resetConnectionLimit", json!({"sourceId": s}))
        .await;
    assert!(due(&c, &s), "forgetting the result left the backoff");
    c.ok("downloads.cancel", json!({"id": d.id})).await;
}

/// Movie 1 of 64 MiB at 6 MiB/s per connection on a source that reports
/// one connection and enforces none, probed in steps of `step`, run to
/// completion. A round starts at a once-a-second check while 32 MiB are
/// left: the first 32 MiB leave a busy machine five of those checks, and
/// the last 32 MiB outlast a 2 s step.
async fn ends_mid_probe(c: &Ctx, source: &str, seed: u64, step: Duration) -> Panel {
    iptv_core::downloads::set_probe_timing(&c.state, step, WEEK);
    let panel = Panel::spawn(seed).await;
    panel.set_reported(1);
    let size = 64 * MIB;
    panel.file(1, size, 6 * 1024);
    let s = add_xtream_source(&c.state, source, &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    tokio::time::sleep(Duration::from_millis(300)).await;
    panel
}

/// The transfer completes after its probe held one more connection for a
/// full step: that count is kept as a lower bound, retested soon.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_transfer_that_ends_mid_probe_keeps_what_the_round_proved() {
    let c = xctx().await;
    let _panel = ends_mid_probe(&c, "kept", 62, Duration::from_secs(2)).await;
    let limit = limit_of(&c, "kept").await;
    let learned = limit.learned.expect("a learned limit");
    assert!(learned >= 2, "learned {learned}");
    let next = chrono::DateTime::parse_from_rfc3339(&limit.next_probe_at.unwrap()).unwrap();
    let left = next.with_timezone(&chrono::Utc) - chrono::Utc::now();
    assert!(left <= chrono::Duration::minutes(11), "retested in {left}");
}

/// The transfer completes before its probe held anything above the
/// reported limit for a step: nothing is recorded, and the source backs
/// off as after an aborted round.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_transfer_that_ends_before_its_probe_proved_anything_backs_off() {
    let c = xctx().await;
    let _panel = ends_mid_probe(&c, "short", 63, Duration::from_secs(60)).await;
    let limit = limit_of(&c, "short").await;
    assert_eq!(limit.learned, None);
    assert!(!limit.probing);
    assert!(!due(&c, "short"), "no backoff after the round");
}

/// Extra connections never get an answer while the open stream runs: after
/// a few tries the run keeps its one connection, and the stream is never
/// torn down and started again.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn extra_connections_that_never_open_leave_the_stream_running() {
    let c = ctx().await;
    c.limit(3).await;
    // Each unanswered request waits 2 s, longer than the once-a-second
    // breakdown, so a breakdown always lands while one waits. 48 MiB at
    // 2 MiB/s outlasts the four tries and the 1 + 2 + 4 s between them.
    iptv_core::downloads::set_idle_timeout(&c.state, Some(Duration::from_secs(2)));
    let panel = Panel::spawn(64).await;
    panel.set_enforced(1);
    panel.set_limit_mode(dl_panel::LimitMode::Hang);
    let size = 48 * MIB;
    panel.file(1, size, 2048);
    let d = c.start(&panel.url(1)).await;
    let stats = stats_until_done(&c, d.id).await;
    let path = PathBuf::from(c.get(d.id).await.file_path.unwrap());
    dl_panel::is_exact(1, size, &path).unwrap();
    let hung = panel.counts().get("hung").copied().unwrap_or(0);
    assert!((1..=4).contains(&hung), "{hung} requests hung");
    let opens = panel
        .log()
        .iter()
        .filter(|l| l.status < 300 && l.range.is_none_or(|r| r.0 == 0))
        .count();
    assert_eq!(opens, 1, "the stream started over: {:?}", panel.log());
    let notes = one_connection_notes(&stats);
    assert!(
        notes.iter().all(|n| n["reason"] != "refused"),
        "blamed a refusal: {notes:?}"
    );
    assert!(
        notes.iter().any(|n| n["reason"] == "unreachable"),
        "no note says why: {notes:?}"
    );
    // From the fall-back on, no limit is blamed (the note explains it),
    // and an account limit never while fewer connections run than it allows.
    let fell = stats
        .iter()
        .position(|s| {
            s["notes"]
                .as_array()
                .is_some_and(|n| n.iter().any(|n| n["reason"] == "unreachable"))
        })
        .unwrap();
    for s in &stats {
        let held = s["connections"].as_array().map_or(0, Vec::len) as i64;
        if s["limiting"]["kind"] == "accountLimit" {
            assert!(
                held >= s["limiting"]["limit"].as_i64().unwrap(),
                "an account limit with {held} connections: {s}"
            );
        }
    }
    for s in &stats[fell..] {
        assert!(s["limiting"].is_null(), "blamed after the fall-back: {s}");
    }
}

/// A row's plain `.part` (written on A in one stream) and a run spread to
/// B, driven directly so nothing upstream keeps the row home: the run asks
/// B from byte 0, and the file is B's copy throughout.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_run_on_a_plain_part_starts_from_zero() {
    use iptv_core::downloads::manager::TaskCtl;
    use iptv_core::downloads::transfer::{self, Outcome};
    let c = xctx().await;
    let size = 24 * MIB;
    let (a, b) = (Panel::spawn(65).await, Panel::spawn(66).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
        p.set_validators(Validators::None);
    }
    a.file(1, size, 2 * 1024);
    b.file_variant(1, size, 8 * 1024, Variant::DiffersOutsideSamples);
    let (sa, sb, _) = c.copies(&a, &b, "direct").await;
    {
        let mut s = c.state.settings.write();
        s.download_single_connection = vec![sa.clone(), sb.clone()];
        s.download_use_mirrors = false;
    }
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "reached 4 MiB on A", |d| {
        d.bytes_downloaded >= 4 * MIB as i64
    })
    .await;
    let part = c.pause(d.id).await;
    assert!(!sidecar(&part).exists(), "a plain .part");
    assert!(std::fs::metadata(&part).unwrap().len() >= 4 * MIB);
    let seen = b.log().len();
    let ctl = TaskCtl::detached_spread(&sa, CopyRef::new(movie_ref(&sb, 1), None));
    let mgr = iptv_core::downloads::manager::manager(&c.state);
    let out = transfer::run(&c.state, d.id, &ctl, &mgr).await;
    let Outcome::Completed { file_path, .. } = out else {
        panic!("{out:?}");
    };
    let asked: Vec<_> = b.log()[seen..]
        .iter()
        .filter(|l| l.file == 1 && l.status < 300)
        .map(|l| l.range)
        .collect();
    assert!(
        asked.first().is_some_and(|r| r.is_none_or(|r| r.0 == 0)),
        "the run did not start at byte 0: {asked:?}"
    );
    one_copy(Path::new(&file_path), size, Variant::DiffersOutsideSamples).unwrap();
    assert!(
        dl_panel::is_exact(1, size, Path::new(&file_path)).is_err(),
        "B's copy is the canonical one"
    );
}

/// A row spread first to B (ETag) then home to A (no validator), paused
/// twice: the second resume on A keeps the bytes on disk. The row's
/// validator was B's: it says nothing about A's copy.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_resume_at_home_after_a_spread_keeps_the_bytes() {
    let c = xctx().await;
    let size = 64 * MIB;
    let (a, b) = (Panel::spawn(70).await, Panel::spawn(71).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.set_validators(Validators::None);
    a.file(1, size, 2 * 1024);
    b.file(1, size, 2 * 1024);
    let (sa, sb, _) = c.copies(&a, &b, "home").await;
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "8 MiB on B", |d| {
        d.served_by.as_deref() == Some(sb.as_str()) && d.bytes_downloaded >= 8 * MIB as i64
    })
    .await;
    c.pause(d.id).await;
    // Playback moves to B, so the row goes home to A.
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sb.clone()]).await;
    c.ok("downloads.resume", json!({"id": d.id})).await;
    let before = c.get(d.id).await.bytes_downloaded;
    c.wait_until(d.id, "more on A", |r| {
        r.status == DownloadStatus::Downloading
            && r.served_by.is_none()
            && r.bytes_downloaded >= before + 8 * MIB as i64
    })
    .await;
    c.pause(d.id).await;
    let held = c.get(d.id).await.bytes_downloaded;
    let from = a.log().len();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    until("A asked again", || a.log().len() > from).await;
    tokio::time::sleep(Duration::from_secs(1)).await;
    let new: Vec<_> = a.log().into_iter().skip(from).collect();
    let restarted = new
        .iter()
        .any(|l| l.range.map(|r| r.0) == Some(0) || l.range.is_none());
    c.ok("downloads.cancel", json!({"id": d.id})).await;
    assert!(
        !restarted,
        "the resume on A started over from byte 0 with {held} bytes on disk: {new:?}"
    );
}

/// Bytes the sidecar at `part` says are written.
fn written(part: &Path) -> i64 {
    let v = read_json(&sidecar(part));
    v["segments"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["pos"].as_i64().unwrap() - s["start"].as_i64().unwrap())
        .sum()
}

/// The row got bytes at home on A (in segments), then A plays and B's copy
/// is replaced on the provider (`total` bytes now) before the row is
/// spread there: the bytes from A stay, the row goes back to the queue
/// and B is no longer taken for A's copy.
async fn a_changed_spread_copy(seeds: (u64, u64), tag: &str, total: u64) {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(seeds.0).await, Panel::spawn(seeds.1).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
        p.set_validators(Validators::None);
    }
    a.file(1, size, 2 * 1024);
    b.file(1, size, 2 * 1024);
    let (sa, sb, own) = c.copies(&a, &b, tag).await;
    // B plays, so the first run stays on A alone.
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sb.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "8 MiB on A", |r| {
        r.served_by.is_none() && r.bytes_downloaded >= 8 * MIB as i64
    })
    .await;
    let part = c.pause(d.id).await;
    let held = written(&part);
    assert!(held >= 8 * MIB as i64, "the sidecar holds {held} bytes");
    // B's file is replaced; A plays now, B is free.
    b.file_variant(1, total, 2 * 1024, Variant::Differs);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let from_b = b.log().len();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    until("B asked", || {
        b.log()
            .iter()
            .skip(from_b)
            .any(|l| l.route == "movie" && l.range.is_some())
    })
    .await;
    c.wait_until(d.id, "the row back in the queue", |r| {
        r.status == DownloadStatus::Queued
    })
    .await;
    let kept = sidecar(&part).exists().then(|| written(&part));
    let identical = c.identical(&own).await;
    c.ok("downloads.cancel", json!({"id": d.id})).await;
    assert!(
        kept.is_some_and(|k| k >= held),
        "the {held} bytes from A were thrown away (the sidecar holds {kept:?})"
    );
    assert!(
        !identical.iter().any(|c| c.source_id() == sb),
        "B is still taken for A's copy: {identical:?}"
    );
}

/// B answers with another total: the run sees it in the range answers.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_copy_with_another_total_keeps_the_home_bytes() {
    a_changed_spread_copy((76, 77), "chg", 50 * MIB).await;
}

/// B answers with the same total and other bytes: the run sees it where
/// B's bytes meet A's.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_copy_with_other_bytes_keeps_the_home_bytes() {
    a_changed_spread_copy((78, 79), "chg2", 48 * MIB).await;
}

/// Waits until B (sidecar entry 1) wrote bytes into the `.part` of row
/// `id` as a mirror. Returns the `.part`.
async fn mirror_wrote(c: &Ctx, id: i64) -> PathBuf {
    let row = c
        .wait_until(id, "has a destination", |r| r.file_path.is_some())
        .await;
    let part = PathBuf::from(format!("{}.part", row.file_path.unwrap()));
    until("B wrote as a mirror", || {
        std::fs::read(sidecar(&part))
            .ok()
            .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
            .is_some_and(|v| {
                v["sources"].as_array().is_some_and(|s| s.len() == 2)
                    && v["segments"].as_array().is_some_and(|segs| {
                        segs.iter().any(|s| {
                            s["src"] == 1
                                && s["pos"].as_i64().unwrap() > s["start"].as_i64().unwrap()
                        })
                    })
            })
    })
    .await;
    part
}

/// Ends row `id`: once B is no longer taken for A's copy, A is freed and
/// the row completes there. Returns the file and whether B was dropped.
async fn complete_freeing_a(c: &Ctx, id: i64, own: &CopyRef, sb: &str) -> (PathBuf, bool) {
    let deadline = Instant::now() + WAIT;
    let mut dropped = false;
    loop {
        let r = c.get(id).await;
        if r.status == DownloadStatus::Completed {
            iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
            return (PathBuf::from(r.file_path.unwrap()), dropped);
        }
        assert!(
            r.status != DownloadStatus::Failed && Instant::now() < deadline,
            "never completed: {r:?}"
        );
        if !dropped && !c.identical(own).await.iter().any(|x| x.source_id() == sb) {
            dropped = true;
            iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

/// A (own copy) and B both send ETags; B passes the samples and differs
/// elsewhere. B wrote as a mirror and the run paused before any overlap
/// check saw its bytes; A plays, and the row is spread to B. A's bytes
/// were checked against A's file, not B's: the run on B compares them,
/// ends as a respread with the pair's verdict gone, and the file is A's.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_mirror_that_becomes_the_authority_compares_the_old_bytes() {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(80).await, Panel::spawn(81).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 1024);
    b.file_variant(1, size, 1024, Variant::DiffersOutsideSamples);
    let (sa, sb, own) = c.copies(&a, &b, "m2a").await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    mirror_wrote(&c, d.id).await;
    c.pause(d.id).await;
    assert_eq!(
        c.identical(&own).await.len(),
        1,
        "no check saw B's bytes yet"
    );
    a.set_speed(1, 8 * 1024);
    b.set_speed(1, 8 * 1024);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    c.ok("downloads.resume", json!({"id": d.id})).await;
    let (path, dropped) = complete_freeing_a(&c, d.id, &own, &sb).await;
    assert!(dropped, "B is still taken for A's copy");
    dl_panel::is_exact(1, size, &path).expect("the file is A's copy throughout");
}

/// The reverse order: the row's bytes come from a spread run on B (ETag),
/// which passes the samples and differs elsewhere, then the row goes home
/// to A (ETag). B's bytes were checked against B's file: the run on A
/// compares them, drops them with B's verdict, and the file is A's.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn a_spread_runs_bytes_are_compared_again_at_home() {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(82).await, Panel::spawn(83).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 2 * 1024);
    b.file_variant(1, size, 2 * 1024, Variant::DiffersOutsideSamples);
    let (sa, sb, own) = c.copies(&a, &b, "a2m").await;
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "8 MiB on B", |r| {
        r.served_by.as_deref() == Some(sb.as_str()) && r.bytes_downloaded >= 8 * MIB as i64
    })
    .await;
    c.pause(d.id).await;
    a.set_speed(1, 8 * 1024);
    // B plays now: the row goes home to A, with no mirror.
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sb.clone()]).await;
    c.ok("downloads.resume", json!({"id": d.id})).await;
    let end = c
        .wait_until(d.id, "completed", |r| {
            matches!(r.status, DownloadStatus::Completed | DownloadStatus::Failed)
        })
        .await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    assert_eq!(end.status, DownloadStatus::Completed, "{end:?}");
    dl_panel::is_exact(1, size, Path::new(&end.file_path.unwrap()))
        .expect("the file is A's copy throughout");
    assert!(
        !c.identical(&own).await.iter().any(|x| x.source_id() == sb),
        "B is still taken for A's copy"
    );
}

/// The control: B is A's copy (both with ETags). The mirror becomes the
/// authority, the comparisons pass, and the file completes on B.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn an_identical_mirror_that_becomes_the_authority_completes() {
    let c = xctx().await;
    let size = 48 * MIB;
    let (a, b) = (Panel::spawn(84).await, Panel::spawn(85).await);
    for p in [&a, &b] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file(1, size, 1024);
    b.file(1, size, 1024);
    let (sa, sb, own) = c.copies(&a, &b, "same").await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    mirror_wrote(&c, d.id).await;
    c.pause(d.id).await;
    a.set_speed(1, 8 * 1024);
    b.set_speed(1, 8 * 1024);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let from_b = b.log().len();
    c.ok("downloads.resume", json!({"id": d.id})).await;
    let end = c
        .wait_until(d.id, "completed", |r| {
            matches!(r.status, DownloadStatus::Completed | DownloadStatus::Failed)
        })
        .await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    assert_eq!(end.status, DownloadStatus::Completed, "{end:?}");
    assert!(
        b.log().iter().skip(from_b).any(|l| l.route == "movie"),
        "the run went on B"
    );
    dl_panel::is_exact(1, size, Path::new(&end.file_path.unwrap())).unwrap();
    assert!(c.identical(&own).await.iter().any(|x| x.source_id() == sb));
}

/// Fingerprints `copy` and checks it against every other source. Returns
/// how many copies are identical to it.
async fn verify_copy(c: &Ctx, copy: &CopyRef) -> usize {
    let ep = shared::resolve(&c.state, copy).await.unwrap();
    let fp = mirrors::fingerprint(&c.state, &ep).await.unwrap();
    let (k, f) = (copy.clone(), fp.clone());
    c.state
        .db_call(move |c| mirrors::store_fingerprint(c, &k, &f))
        .await
        .unwrap();
    let mgr = iptv_core::downloads::manager::manager(&c.state);
    mirrors::identical_copies(&c.state, &mgr, copy, &fp, &[])
        .await
        .len()
}

/// Sources for `panels`, movie 1 under one title on each, probes off and
/// equivalent copies allowed.
async fn equivalent_sources(c: &Ctx, panels: &[&Panel], tag: &str) -> Vec<String> {
    let mut ids = Vec::new();
    for (i, p) in panels.iter().enumerate() {
        let s = add_xtream_source(&c.state, &format!("{tag}-{i}"), p).await;
        add_movie(&c.state, &s, 1, "Two Copies (2022)", Some(2022), "mp4").await;
        ids.push(s);
    }
    let mut settings = c.state.settings.write();
    settings.download_probe_disabled = ids.clone();
    settings.download_allow_equivalent = true;
    ids
}

fn movie_requests(panel: &Panel, from: usize) -> usize {
    panel
        .log()
        .iter()
        .skip(from)
        .filter(|l| l.route == "movie" && l.file == 1)
        .count()
}

/// A row of A holds bytes from its equivalent origin B (two sources of
/// three; the third, C, is added once the origin is set).
struct OriginRow {
    a: Panel,
    b: Panel,
    cc: Panel,
    sa: String,
    sb: String,
    sc: String,
    cb: CopyRef,
    id: i64,
    part: PathBuf,
    held: i64,
}

async fn origin_row(c: &Ctx, seed: u64, tag: &str, own: Variant, third: Variant) -> OriginRow {
    let size = 24 * MIB;
    let (a, b, cc) = (
        Panel::spawn(seed).await,
        Panel::spawn(seed + 1).await,
        Panel::spawn(seed + 2).await,
    );
    for p in [&a, &b, &cc] {
        p.set_reported(1);
        p.set_enforced(1);
    }
    a.file_variant(1, size, 2 * 1024, own);
    b.file(1, size, 2 * 1024);
    cc.file_variant(1, size, 2 * 1024, third);
    let ids = equivalent_sources(c, &[&a, &b], tag).await;
    let (sa, sb) = (ids[0].clone(), ids[1].clone());
    let own = CopyRef::new(movie_ref(&sa, 1), None);
    let cb = CopyRef::new(movie_ref(&sb, 1), None);
    assert_eq!(verify_copy(c, &own).await, 0, "B is only equivalent");
    iptv_core::downloads::set_playback(&c.state, "tv", vec![sa.clone()]).await;
    let d = c.start_movie(&sa, 1, &a.movie_url(1)).await;
    c.wait_until(d.id, "4 MiB from B", |r| {
        r.served_by.as_deref() == Some(sb.as_str()) && r.bytes_downloaded > 4 * MIB as i64
    })
    .await;
    let part = c.pause(d.id).await;
    let row = c.get(d.id).await;
    assert_eq!(row.origin.as_ref(), Some(&cb), "B is the origin");
    let sc = add_xtream_source(&c.state, &format!("{tag}-2"), &cc).await;
    add_movie(&c.state, &sc, 1, "Two Copies (2022)", Some(2022), "mp4").await;
    c.state
        .settings
        .write()
        .download_probe_disabled
        .push(sc.clone());
    verify_copy(c, &cb).await;
    assert!(
        c.identical(&cb).await.iter().any(|x| x.source_id() == sc),
        "C passes the origin's samples"
    );
    OriginRow {
        a,
        b,
        cc,
        sa,
        sb,
        sc,
        cb,
        id: d.id,
        part,
        held: row.bytes_downloaded,
    }
}

/// A row with an origin on B is spread to C, verified identical to B, and
/// C's file was replaced meanwhile. The respread retires C's verdict
/// against the origin (the pair that made C a target), so the row is not
/// placed on C again while A and B stay busy.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn an_origin_row_spread_to_a_changed_copy_leaves_it() {
    let c = xctx().await;
    iptv_core::downloads::set_wait_timing(
        &c.state,
        Duration::from_secs(60),
        Duration::from_secs(120),
    );
    let r = origin_row(&c, 86, "o-chg", Variant::Differs, Variant::Same).await;
    r.cc.file_variant(1, 30 * MIB, 2 * 1024, Variant::Same);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![r.sa.clone(), r.sb.clone()]).await;
    let from_c = r.cc.log().len();
    c.ok("downloads.resume", json!({"id": r.id})).await;
    tokio::time::sleep(Duration::from_secs(10)).await;
    let asked = movie_requests(&r.cc, from_c);
    let still = c.identical(&r.cb).await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    c.ok("downloads.cancel", json!({"id": r.id})).await;
    assert!(
        !still.iter().any(|x| x.source_id() == r.sc),
        "C is still taken for the origin's copy: {still:?}"
    );
    let log: Vec<_> = r.cc.log().into_iter().skip(from_c).collect();
    // One placement: C's fingerprint (three samples) and one range.
    assert!(asked <= 4, "C was asked {asked} times in 10 s: {log:?}");
}

/// A row with an origin on B is spread to C, which passes B's samples and
/// differs elsewhere: the bytes from B stay, the row goes back to the
/// queue, and once B is free the file is B's throughout.
#[tokio::test(flavor = "multi_thread", worker_threads = 6)]
async fn an_origin_row_spread_to_another_file_keeps_the_origin_bytes() {
    let c = xctx().await;
    iptv_core::downloads::set_wait_timing(
        &c.state,
        Duration::from_secs(60),
        Duration::from_secs(120),
    );
    let r = origin_row(
        &c,
        89,
        "o-oth",
        Variant::Differs,
        Variant::DiffersOutsideSamples,
    )
    .await;
    iptv_core::downloads::set_playback(&c.state, "tv", vec![r.sa.clone(), r.sb.clone()]).await;
    let from_c = r.cc.log().len();
    c.ok("downloads.resume", json!({"id": r.id})).await;
    until("C asked", || movie_requests(&r.cc, from_c) > 0).await;
    let deadline = Instant::now() + Duration::from_secs(15);
    let row = loop {
        let row = c.get(r.id).await;
        if row.status == DownloadStatus::Queued || Instant::now() > deadline {
            break row;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let kept = std::fs::read(sidecar(&r.part))
        .ok()
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .map(|v| {
            v["segments"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|s| {
                    let k = s["src"].as_u64().unwrap() as usize;
                    v["sources"][k]["copy"]["ref"]["sourceId"] == r.sb.as_str()
                })
                .map(|s| s["pos"].as_i64().unwrap() - s["start"].as_i64().unwrap())
                .sum::<i64>()
        });
    assert_eq!(row.status, DownloadStatus::Queued, "{row:?}");
    assert!(
        kept.is_some_and(|k| k >= r.held),
        "the {} bytes from the origin were thrown away (kept {kept:?})",
        r.held
    );
    // B is free: the row ends there.
    r.b.set_speed(1, 16 * 1024);
    r.a.set_speed(1, 16 * 1024);
    iptv_core::downloads::set_playback(&c.state, "tv", vec![r.sa.clone()]).await;
    let end = c
        .wait_until(r.id, "ended", |d| {
            matches!(d.status, DownloadStatus::Completed | DownloadStatus::Failed)
        })
        .await;
    iptv_core::downloads::set_playback(&c.state, "tv", Vec::new()).await;
    assert_eq!(end.status, DownloadStatus::Completed, "{end:?}");
    dl_panel::is_exact(1, 24 * MIB, Path::new(&end.file_path.unwrap()))
        .expect("the file is the origin's copy throughout");
}

/// Waits until the round on `source` that follows `before` ended: the
/// record was written again. Returns the limits entry then.
async fn round_after(
    c: &Ctx,
    source: &str,
    before: &iptv_core::model::SourceConnectionLimit,
    within: Duration,
) -> iptv_core::model::SourceConnectionLimit {
    let deadline = Instant::now() + within;
    loop {
        let l = limit_of(c, source).await;
        if (!l.probing && l.probed_at != before.probed_at) || Instant::now() >= deadline {
            return l;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
}

/// The retest of a learned limit of 3 on a panel that takes exactly 3,
/// while the transfer's third request waits at the panel (not counted
/// there yet): no round starts until it has its answer, and the round then
/// records the 3 the panel holds, not 4.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_probe_waits_until_every_connection_has_its_answer() {
    let c = xctx().await;
    // The waiting connection carries nothing: the ramp must not take it
    // back, nor replace it as slow, while it waits.
    iptv_core::downloads::set_ramp_timing(
        &c.state,
        Duration::from_secs(10),
        Duration::from_secs(30),
    );
    let panel = Panel::spawn(92).await;
    panel.set_reported(1);
    panel.set_enforced(3);
    let size = 160 * MIB;
    panel.file(1, size, 1024);
    let s = add_xtream_source(&c.state, "inflight", &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    learned_limit(&c, &s, 3, 1).await;
    iptv_core::downloads::age_connection_limit(&c.state, &s, WEEK + Duration::from_secs(60))
        .await
        .unwrap();
    let before = limit_of(&c, &s).await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    until("two connections", || panel.open() == 2).await;
    let gate = panel.hold_next_head();
    gate.held().await;
    // The engine looks for a due retest once a second.
    tokio::time::sleep(Duration::from_secs(3)).await;
    assert_eq!(
        probe_requests(&panel, size),
        0,
        "a round started while a connection waited for its answer"
    );
    gate.release();
    let after = round_after(&c, &s, &before, WAIT).await;
    assert!(!after.probing, "the round never ended");
    assert_eq!(
        after.learned,
        Some(3),
        "the round recorded more than the panel holds"
    );
    assert_eq!(panel.peak(), 3);
    c.ok("downloads.cancel", json!({"id": d.id})).await;
}

/// One trial: a learned limit of 3 on a panel that takes exactly 3, its
/// retest falling due about a second before the transfer's third segment
/// ends; `k` moves that end against the engine's once-a-second tick.
/// Returns what the source's record says after the round, and whether the
/// round wrote it.
async fn retest_near_a_segment_end(k: u64) -> (Option<i64>, bool) {
    let c = xctx().await;
    let kbps = 2048 + 10 * k;
    let panel = Panel::spawn(93 + k).await;
    panel.set_reported(1);
    panel.set_enforced(3);
    let size = 160 * MIB;
    panel.file(1, size, kbps);
    let s = add_xtream_source(&c.state, &format!("sweep{k}"), &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    learned_limit(&c, &s, 3, 1).await;
    let t0 = Instant::now();
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    until("three requests", || panel.log().len() >= 3).await;
    let t3 = t0.elapsed().as_secs_f64();
    let third = panel.log()[2].range.expect("a range");
    let len = third.1.expect("an end") - third.0 + 1;
    let ends = t3 + len as f64 / (kbps * 1024) as f64;
    // Due at the engine's tick about a second before that end.
    loop {
        let got = c
            .collect("downloads.stats", d.id, Duration::from_millis(20))
            .await;
        if !got.is_empty() && t0.elapsed().as_secs_f64() >= ends - 1.2 {
            break;
        }
        assert!(t0.elapsed().as_secs_f64() < ends + 5.0, "no tick seen");
    }
    iptv_core::downloads::age_connection_limit(&c.state, &s, WEEK + Duration::from_secs(60))
        .await
        .unwrap();
    let aged = limit_of(&c, &s).await;
    let after = round_after(&c, &s, &aged, Duration::from_secs(40)).await;
    assert!(panel.peak() <= 3);
    // A trial whose round records nothing (a segment ended before the round
    // proved anything, which counts as aborted, or the transfer was still
    // splitting its segments when too little of the file was left for a
    // round to start) waits out the 40 s above, and the download can finish
    // meanwhile: a completed row cannot be canceled, and needs no stopping.
    if let Err(e) = c
        .router
        .dispatch(c.state.clone(), "downloads.cancel", json!({"id": d.id}))
        .await
    {
        let status = c.get(d.id).await.status;
        assert_eq!(
            status,
            DownloadStatus::Completed,
            "downloads.cancel failed: {e}"
        );
    }
    (after.learned, after.probed_at != aged.probed_at)
}

/// Retests that start around a segment's end, where the transfer closes a
/// connection and opens the next: no round records more than the 3
/// connections the panel takes.
#[tokio::test(flavor = "multi_thread", worker_threads = 8)]
async fn a_retest_near_a_segment_end_never_records_more_than_the_panel_holds() {
    let trials = (0..8u64).map(|k| tokio::spawn(retest_near_a_segment_end(k)));
    let mut all = Vec::new();
    for t in trials {
        all.push(t.await.unwrap());
    }
    assert!(
        all.iter().all(|(l, _)| l.is_some_and(|l| l <= 3)),
        "a round recorded more than the panel's 3: {all:?}"
    );
    // A trial whose round recorded nothing returns the aged record's 3,
    // which passes the check above whether or not a round ran. About one
    // trial in 150 records nothing by design; more than two of eight means
    // retests near a segment end stopped working.
    let recorded = all.iter().filter(|(_, wrote)| *wrote).count();
    assert!(
        recorded >= 6,
        "only {recorded} of 8 retests recorded anything: {all:?}"
    );
}

/// A learned limit of 4 on a panel that now takes 3 (its retest a week
/// away): the first download's fourth connection is refused, which lowers
/// the record to the 3 that were open and retests it soon; the next
/// download holds 3 connections with no refusal.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refusal_below_a_learned_limit_lowers_it() {
    let c = xctx().await;
    let panel = Panel::spawn(101).await;
    panel.set_reported(1);
    panel.set_enforced(3);
    let size = 48 * MIB;
    for f in 1..=2 {
        panel.file(f, size, 2048);
    }
    let s = add_xtream_source(&c.state, "stale", &panel).await;
    for f in 1..=2 {
        add_movie(&c.state, &s, f, &format!("Movie {f}"), None, "mp4").await;
    }
    learned_limit(&c, &s, 4, 1).await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    assert!(panel.counts().get("refused").copied().unwrap_or(0) >= 1);
    let l = limit_of(&c, &s).await;
    assert_eq!(l.learned, Some(3), "the record was not lowered");
    let next = chrono::DateTime::parse_from_rfc3339(&l.next_probe_at.unwrap()).unwrap();
    let left = next.with_timezone(&chrono::Utc) - chrono::Utc::now();
    assert!(left <= chrono::Duration::minutes(11), "retested in {left}");

    let refused = panel.counts().get("refused").copied().unwrap_or(0);
    let d = c.start_movie(&s, 2, &panel.movie_url(2)).await;
    until("three connections", || panel.open() == 3).await;
    let stats = stats_until_done(&c, d.id).await;
    let path = PathBuf::from(c.get(d.id).await.file_path.unwrap());
    dl_panel::is_exact(2, size, &path).unwrap();
    assert_eq!(
        panel.counts().get("refused").copied().unwrap_or(0),
        refused,
        "the next download was refused"
    );
    let notes = one_connection_notes(&stats);
    assert!(notes.is_empty(), "fell to one connection: {notes:?}");
}

/// A learned limit of 3 on a panel that takes only the 2 it reports: the
/// refusal of the third connection forgets the record, and the source is
/// not probed again for a while.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_refusal_at_the_reported_limit_forgets_the_learned_one() {
    let c = xctx().await;
    let panel = Panel::spawn(102).await;
    panel.set_reported(2);
    panel.set_enforced(2);
    let size = 48 * MIB;
    panel.file(1, size, 2048);
    let s = add_xtream_source(&c.state, "gone", &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    learned_limit(&c, &s, 3, 2).await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    let path = c.completed(d.id).await;
    dl_panel::is_exact(1, size, &path).unwrap();
    assert!(panel.counts().get("refused").copied().unwrap_or(0) >= 1);
    assert_eq!(limit_of(&c, &s).await.learned, None, "the record was kept");
    assert!(!due(&c, &s), "no backoff after the correction");
}

/// What [`lag_run`] saw.
struct LagRun {
    panel: Panel,
    /// Seconds from the first refused request to the first one-connection
    /// note, when both came.
    fell_after: Option<f64>,
    notes: Vec<Value>,
}

/// A learned limit of 3 on a panel that enforces 3 and counts a closed
/// body for `lag` more, its 64 MiB at 1 MiB/s per connection. The
/// transfer's third connection is fast: it ends long before the other two,
/// so its replacement is asked for right after a close. With `lower`, the
/// panel takes only 2 once it is open (another device took one). Runs the
/// download to completion.
async fn lag_run(seed: u64, tag: &str, lag: Duration, lower: bool) -> LagRun {
    let c = xctx().await;
    let panel = Panel::spawn(seed).await;
    panel.set_reported(1);
    panel.set_enforced(3);
    panel.set_lag(lag);
    let size = 64 * MIB;
    panel.file(1, size, 1024);
    let s = add_xtream_source(&c.state, tag, &panel).await;
    add_movie(&c.state, &s, 1, "Movie 1", None, "mp4").await;
    learned_limit(&c, &s, 3, 1).await;
    let d = c.start_movie(&s, 1, &panel.movie_url(1)).await;
    until("two connections", || panel.open() == 2).await;
    panel.set_speed(1, 16 * 1024);
    until("three connections", || panel.open() == 3).await;
    if lower {
        panel.set_enforced(2);
    } else {
        panel.set_speed(1, 1024);
    }
    let t0 = Instant::now();
    let deadline = t0 + Duration::from_secs(300);
    let (mut first_refusal, mut fell) = (None, None);
    let mut stats = Vec::new();
    loop {
        let got = c
            .collect("downloads.stats", d.id, Duration::from_millis(100))
            .await;
        let now = t0.elapsed().as_secs_f64();
        if first_refusal.is_none() && panel.counts().get("refused").copied().unwrap_or(0) > 0 {
            first_refusal = Some(now);
        }
        if fell.is_none() && !one_connection_notes(&got).is_empty() {
            fell = Some(now);
        }
        stats.extend(got);
        match c.get(d.id).await.status {
            DownloadStatus::Completed => break,
            DownloadStatus::Failed | DownloadStatus::Canceled => panic!("the download ended"),
            _ => {}
        }
        assert!(Instant::now() < deadline, "the download never ended");
    }
    let path = PathBuf::from(c.get(d.id).await.file_path.unwrap());
    dl_panel::is_exact(1, size, &path).unwrap();
    LagRun {
        panel,
        fell_after: first_refusal.zip(fell).map(|(r, f)| f - r),
        notes: one_connection_notes(&stats),
    }
}

/// A panel that counts a closed body for 5 s, longer than AFTER_CLOSE:
/// the retries of a streak that began right after a close are the same
/// lag, so the run keeps its three connections.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_long_close_lag_keeps_the_three_connections() {
    let r = lag_run(103, "lag5", Duration::from_secs(5), false).await;
    let refused = r.panel.counts().get("refused").copied().unwrap_or(0);
    assert!(refused >= 1, "the panel's lag never refused a connection");
    assert!(r.notes.is_empty(), "fell to one connection: {:?}", r.notes);
    assert_eq!(r.panel.peak(), 3);
}

/// The panel takes 2 instead of 3 mid-run (another device took one). The
/// third connection is fast and ends long before the other two, so its
/// replacement is refused right after a close: the streak ends as a real
/// refusal, and the run falls to one connection within the retry waits
/// (1 + 2 + 4 s, plus the requests) of the first refused request, having
/// sent at most LAG_REFUSALS + 1 = 4 refused ones.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_limit_lowered_mid_run_falls_to_one_connection_in_bounded_time() {
    let r = lag_run(104, "low2", Duration::ZERO, true).await;
    let refused = r.panel.counts().get("refused").copied().unwrap_or(0);
    assert!(!r.notes.is_empty(), "never fell to one connection");
    let fell = r.fell_after.expect("a refusal before the note");
    assert!(
        fell <= 10.0,
        "fell to one connection {fell:.1} s after the first refusal"
    );
    assert!(refused <= 4, "{refused} refused requests");
}
