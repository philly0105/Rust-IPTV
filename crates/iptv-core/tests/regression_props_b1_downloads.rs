//! Property tests for download bugs (hardening run, bugs-rust-1):
//!
//! - 7939cbe9: names other downloads hold were matched with case, so on
//!   NTFS or APFS a second download could take a paused one's file.
//! - 9abb2ec3: a segment refused as the open stream reached it was written
//!   shifted, and the file completed with the wrong bytes.
//! - 66893a07: a split download that gave a connection back did not start
//!   the queued download waiting for it.
//! - 3b742eb1: while a plan save synced, the coordinator did not retire
//!   workers, so playback met a full account.
//! - b75cc068: a download asked to yield kept its connection open while its
//!   size waited for the database's write lock.
//!
//! The transfer tests run against `dl_panel` and take seconds per case, so
//! they run few cases and never shrink.

mod dl_panel;

use iptv_core::downloads::naming::{reserve, HeldPaths};
use iptv_core::model::{Download, DownloadStatus};
use iptv_core::rpc::RpcRouter;
use iptv_core::{AppState, BroadcastSink};
use proptest::prelude::*;
use proptest::sample::select;
use proptest::test_runner::Config;
use serde_json::{json, Value};
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(60);
const MIB: u64 = 1024 * 1024;

/// Few cases, no shrinking (each case is a whole transfer) and no
/// regression files.
fn heavy(cases: u32) -> Config {
    Config {
        cases,
        max_shrink_iters: 0,
        failure_persistence: None,
        ..Config::default()
    }
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .unwrap()
}

struct Ctx {
    state: Arc<AppState>,
    router: RpcRouter,
    _tmp: tempfile::TempDir,
}

async fn ctx() -> Ctx {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(65_536);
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
    }
}

impl Ctx {
    async fn ok(&self, cmd: &str, args: Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args)
            .await
            .unwrap_or_else(|e| panic!("{cmd} failed: {e}"))
    }

    async fn start(&self, item: &str, url: &str) -> Download {
        let v = self
            .ok(
                "downloads.start",
                json!({
                    "ref": {"sourceId": "src", "contentType": "movie", "itemId": item},
                    "title": format!("Movie {item}"),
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

    async fn completed(&self, id: i64) -> Download {
        self.wait_until(id, "completed", |d| {
            assert_ne!(d.status, DownloadStatus::Failed, "{:?}", d.error_message);
            d.status == DownloadStatus::Completed
        })
        .await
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

    async fn playback(&self, sources: &[&str]) {
        self.ok(
            "downloads.playback",
            json!({"clientId": "player", "sourceIds": sources}),
        )
        .await;
    }
}

/// Holds the SQLite write lock from a separate connection for `hold`, the
/// way an import's save does.
fn hold_write_lock(state: &AppState, hold: Duration) -> std::thread::JoinHandle<()> {
    let path = state.db_path();
    let (tx, rx) = std::sync::mpsc::channel();
    let h = std::thread::spawn(move || {
        let conn = rusqlite::Connection::open(path).unwrap();
        conn.execute_batch("BEGIN IMMEDIATE").unwrap();
        tx.send(()).unwrap();
        std::thread::sleep(hold);
        conn.execute_batch("COMMIT").unwrap();
    });
    rx.recv().unwrap();
    h
}

/// `name` with the case of each letter flipped where `flips` says so.
fn flip_case(name: &str, flips: &[bool]) -> String {
    name.chars()
        .zip(flips.iter().cycle())
        .map(|(c, &f)| match (f, c.is_ascii_uppercase()) {
            (false, _) => c,
            (true, true) => c.to_ascii_lowercase(),
            (true, false) => c.to_ascii_uppercase(),
        })
        .collect()
}

proptest! {
    /// 7939cbe9: a name another download holds is held in every case, and
    /// a request for it in another case reserves a different file.
    #[test]
    fn a_held_name_is_held_in_any_case(
        stem in "[A-Za-z][A-Za-z ]{0,10}[A-Za-z]",
        ext in select(&["mp4", "mkv", "ts", "MP4"][..]),
        flips in prop::collection::vec(any::<bool>(), 1..16),
    ) {
        let dir = tempfile::tempdir().unwrap();
        let held_name = format!("{stem}.{ext}");
        let asked = flip_case(&held_name, &flips);
        let held = HeldPaths::new([dir.path().join(&held_name).to_string_lossy().into_owned()]);
        prop_assert!(held.contains(&dir.path().join(&asked)), "{} vs {}", held_name, asked);
        let got = reserve(dir.path(), &asked, |p| held.contains(p)).unwrap();
        prop_assert_ne!(got.file_name.to_lowercase(), held_name.to_lowercase());
        prop_assert!(!held.contains(&got.final_path));
    }
}

#[test]
fn a_held_name_is_held_in_any_case_seed() {
    let dir = tempfile::tempdir().unwrap();
    let held = HeldPaths::new([dir.path().join("Movie.mp4").to_string_lossy().into_owned()]);
    assert!(held.contains(&dir.path().join("MOVIE.MP4")));
    let next = reserve(dir.path(), "movie.mp4", |p| held.contains(p)).unwrap();
    assert_eq!(next.file_name, "movie (1).mp4");
}

proptest! {
    #![proptest_config(heavy(4))]

    /// 9abb2ec3: whatever the file's size and speed, a segment refused
    /// just as the open stream reaches it leaves a byte-exact file.
    #[test]
    fn a_segment_refused_at_the_open_stream_is_never_written_shifted(
        seed in 0u64..1_000,
        size in (12 * MIB..=24 * MIB),
        kbps in select(&[2048u64, 4096, 8192][..]),
    ) {
        rt().block_on(async {
            let c = ctx().await;
            c.limit(3).await;
            let panel = dl_panel::Panel::spawn(seed).await;
            panel.file(1, size, kbps);
            panel.cut_next_segment(1);
            let d = c.start("1", &panel.url(1)).await;
            let done = c.completed(d.id).await;
            prop_assert!(panel.cut_fired(), "the refusal landed at the cut");
            let exact = dl_panel::is_exact(1, size, Path::new(&done.file_path.unwrap()));
            prop_assert_eq!(exact, Ok(()), "size {} kbps {}", size, kbps);
            Ok(())
        })?;
    }

    /// 66893a07: a download queued behind a split one that holds both of
    /// the source's connections starts within a few ticks.
    #[test]
    fn a_queued_download_gets_the_connection_a_split_one_gives_back(
        seed in 0u64..1_000,
        size in (16 * MIB..=32 * MIB),
        kbps in 512u64..=1536,
    ) {
        rt().block_on(async {
            let c = ctx().await;
            // An account allowing three leaves downloads two.
            c.limit(3).await;
            let panel = dl_panel::Panel::spawn(seed).await;
            panel.file(1, size, kbps);
            panel.file(2, size, kbps);
            let first = c.start("1", &panel.url(1)).await;
            c.wait_until(first.id, "used two connections", |d| d.connections == Some(2))
                .await;
            let second = c.start("2", &panel.url(2)).await;
            let started = Instant::now();
            c.wait_until(second.id, "started", |d| d.status == DownloadStatus::Downloading)
                .await;
            prop_assert!(
                started.elapsed() < Duration::from_secs(3),
                "waited {:?} (size {}, kbps {})",
                started.elapsed(),
                size,
                kbps
            );
            c.ok("downloads.cancel", json!({"id": first.id})).await;
            c.ok("downloads.cancel", json!({"id": second.id})).await;
            Ok(())
        })?;
    }

    /// 3b742eb1: playback asked for at any point of a slow plan save gets
    /// the extra connection back before `downloads.playback` returns.
    #[test]
    fn a_split_download_makes_room_for_playback_during_a_slow_plan_save(
        seed in 0u64..1_000,
        after_ms in 0u64..=800,
    ) {
        rt().block_on(async {
            let c = ctx().await;
            // An account allowing four leaves downloads three.
            c.limit(4).await;
            iptv_core::downloads::set_slow_sync(&c.state, Duration::from_secs(3));
            iptv_core::downloads::set_ramp_timing(
                &c.state,
                Duration::from_millis(200),
                Duration::from_secs(60),
            );
            let panel = dl_panel::Panel::spawn(seed).await;
            let size = 80 * MIB;
            // Every connection comes at 2 MiB/s, so a third one raises the
            // speed and the ramp keeps it.
            panel.file(1, size, 2048);
            let d = c.start("1", &panel.url(1)).await;
            let deadline = Instant::now() + WAIT;
            while panel.open() < 3 {
                assert!(Instant::now() < deadline, "the download never held three");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            // A worker ends: the split for its successor saves the plan
            // (3 s or more) while the other two stream.
            while panel.open() > 2 {
                assert!(Instant::now() < deadline, "no worker ended");
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            tokio::time::sleep(Duration::from_millis(after_ms)).await;
            c.playback(&["src"]).await;
            // The app holds one on return; the panel hears of a close a moment
            // later.
            prop_assert_eq!(c.get(d.id).await.connections, None, "{} ms into the save", after_ms);
            let noticed = Instant::now() + Duration::from_secs(1);
            while panel.open() > 1 && Instant::now() < noticed {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
            prop_assert_eq!(panel.open(), 1, "{} ms into the save", after_ms);
            c.playback(&[]).await;
            let done = c.completed(d.id).await;
            prop_assert_eq!(dl_panel::is_exact(1, size, Path::new(&done.file_path.unwrap())), Ok(()));
            Ok(())
        })?;
    }

    /// b75cc068: on a one-connection account, a download whose answer came
    /// while the write lock was held lets the connection go as soon as
    /// playback asks, whatever the file and however long it waited.
    #[test]
    fn a_download_waiting_on_the_write_lock_lets_its_connection_go(
        seed in 0u64..1_000,
        size in (4 * MIB..=12 * MIB),
        kbps in 512u64..=2048,
        wait_ms in 100u64..=600,
    ) {
        rt().block_on(async {
            let c = ctx().await;
            c.limit(1).await;
            let panel = dl_panel::Panel::spawn(seed).await;
            panel.file(1, size, kbps);
            let head = panel.hold_next_head();
            let d = c.start("1", &panel.url(1)).await;
            head.held().await;
            let lock = hold_write_lock(&c.state, Duration::from_secs(4));
            head.release();
            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
            prop_assert_eq!(panel.open(), 1, "the answer is open");
            c.playback(&["src"]).await;
            tokio::time::sleep(Duration::from_millis(100)).await;
            let open = panel.open();
            lock.join().unwrap();
            prop_assert_eq!(open, 0, "still open after playback asked ({} ms in)", wait_ms);
            c.playback(&[]).await;
            let done = c.completed(d.id).await;
            prop_assert_eq!(dl_panel::is_exact(1, size, Path::new(&done.file_path.unwrap())), Ok(()));
            Ok(())
        })?;
    }
}
