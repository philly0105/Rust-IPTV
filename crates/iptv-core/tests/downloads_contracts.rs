//! Download rules users rely on, checked end to end against the mock
//! providers (`iptv_fixtures::spawn_mock()` and `dl_panel`):
//!
//! - Two quick resume clicks on one row start one transfer. Two transfers
//!   would write one `.part` at once and open a second connection the
//!   provider counts against the account.
//! - A remove that times out leaves the row and its `.part` alone: deleting
//!   them under a task that is still stopping could orphan a `.part` it
//!   recreates.
//! - The ranges sidecar of a split download never stores a URL. Xtream URLs
//!   carry the account's username and password, and the sidecar sits in the
//!   user's downloads folder.
//! - A failed row's stored message never holds the URL or its credentials:
//!   the UI shows it and the database keeps it.
//! - "Allow equivalent copies" does nothing while "Use mirrors" is off.

mod dl_panel;

use dl_panel::{add_movie, add_xtream_source, movie_ref, Panel};
use iptv_core::downloads::shared::{
    mirror_key, write_record, Fingerprint, MirrorRecord, Verdict, VerdictEntry,
};
use iptv_core::events::NoopSink;
use iptv_core::model::{CopyRef, Download, DownloadStatus};
use iptv_core::rpc::RpcRouter;
use iptv_core::{AppState, RpcErrorCode};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, Instant};

const WAIT: Duration = Duration::from_secs(60);
const MIB: u64 = 1024 * 1024;

/// Secrets the URLs of these tests carry, the way Xtream URLs carry an
/// account: none of them may be written anywhere but the row's own `url`.
const USER: &str = "SecretUser7319";
const PASS: &str = "SecretPass4826";
const TOKEN: &str = "SecretToken5071";

struct Ctx {
    _tmp: tempfile::TempDir,
    state: Arc<AppState>,
    router: RpcRouter,
    srv: iptv_fixtures::MockHandle,
}

async fn ctx() -> Ctx {
    let tmp = tempfile::tempdir().unwrap();
    let state = AppState::new(tmp.path().join("data"), Arc::new(NoopSink), false)
        .await
        .unwrap();
    iptv_core::downloads::init(state.clone()).await.unwrap();
    iptv_core::xtream::init(state.clone()).await.unwrap();
    let mut router = RpcRouter::new();
    iptv_core::downloads::rpc::register(&mut router);
    Ctx {
        _tmp: tmp,
        state,
        router,
        srv: iptv_fixtures::spawn_mock().await,
    }
}

impl Ctx {
    async fn call(&self, cmd: &str, args: Value) -> Result<Value, iptv_core::RpcError> {
        self.router.dispatch(self.state.clone(), cmd, args).await
    }

    async fn ok(&self, cmd: &str, args: Value) -> Value {
        self.call(cmd, args)
            .await
            .unwrap_or_else(|e| panic!("{cmd} failed: {e}"))
    }

    /// Starts item `item` of source `source` from `url`.
    async fn start(&self, source: &str, item: &str, url: &str) -> Download {
        let v = self
            .ok(
                "downloads.start",
                json!({
                    "ref": {"sourceId": source, "contentType": "movie", "itemId": item},
                    "title": format!("Item {item}"),
                    "url": url,
                }),
            )
            .await;
        serde_json::from_value(v).unwrap()
    }

    async fn get(&self, id: i64) -> Download {
        serde_json::from_value(self.ok("downloads.get", json!({"id": id})).await).unwrap()
    }

    async fn list(&self) -> Vec<Download> {
        serde_json::from_value(self.ok("downloads.list", Value::Null).await).unwrap()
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

    /// Requests the mock has answered on `path` so far.
    async fn requests(&self, path: &str) -> u64 {
        let v: Value = reqwest::get(self.srv.url("/__mock/stats"))
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        v["requests"][path].as_u64().unwrap_or(0)
    }

    /// Caches an account status allowing `n` connections for `source`, the
    /// way every Xtream sync does.
    async fn limit(&self, source: &str, n: i64) {
        iptv_core::account::record(
            &self.state,
            iptv_core::account::AccountStatus {
                source_id: source.into(),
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

    /// The `error_message` column of row `id`, read from the database.
    async fn stored_error(&self, id: i64) -> Option<String> {
        self.state
            .db_call(move |c| {
                Ok(c.query_row(
                    "SELECT error_message FROM downloads WHERE id = ?1",
                    [id],
                    |r| r.get(0),
                )?)
            })
            .await
            .unwrap()
    }
}

fn part_of(file_path: &str) -> PathBuf {
    PathBuf::from(format!("{file_path}.part"))
}

fn ranges_of(file_path: &str) -> PathBuf {
    PathBuf::from(format!("{file_path}.part.ranges"))
}

/// True when the file holds exactly the mock's deterministic bytes.
fn is_mock_content(p: &Path) -> bool {
    let got = std::fs::read(p).unwrap();
    got == iptv_fixtures::video_bytes(0, got.len())
}

/// The pieces of a URL found in `text`: a scheme separator (any URL), one
/// of the secrets, or one of `paths` (the request path, which for Xtream
/// holds the account).
fn url_pieces_in(text: &str, paths: &[&str]) -> Vec<String> {
    ["://", USER, PASS, TOKEN]
        .iter()
        .chain(paths)
        .filter(|p| text.contains(*p))
        .map(|p| p.to_string())
        .collect()
}

/// Holds the SQLite write lock from a separate connection for `hold`, so a
/// stopping transfer cannot persist its final state until it is released.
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

/// Two `downloads.resume` calls on one paused row, sent together, start one
/// transfer: the mock sees one more GET, and the file completes byte-exact.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn two_rapid_resumes_of_one_row_start_one_transfer() {
    let c = ctx().await;
    // Slow enough to pause mid-file, and for a second transfer, had one
    // started, to overlap the first.
    iptv_core::downloads::set_rate_limit(&c.state, Some(4 * MIB));
    let size = 8 * MIB;
    let url = c.srv.url(&format!("/files/video.bin?size={size}"));
    let d = c.start("src", "1", &url).await;
    c.wait_until(d.id, "made progress", |d| d.bytes_downloaded >= MIB as i64)
        .await;
    c.ok("downloads.pause", json!({"id": d.id})).await;
    c.wait_until(d.id, "paused", |d| d.status == DownloadStatus::Paused)
        .await;
    let before = c.requests("/files/video.bin").await;

    let (a, b) = tokio::join!(
        c.call("downloads.resume", json!({"id": d.id})),
        c.call("downloads.resume", json!({"id": d.id})),
    );
    a.expect("first resume");
    b.expect("second resume");
    let done = c
        .wait_until(d.id, "completed", |d| d.status == DownloadStatus::Completed)
        .await;
    assert_eq!(
        c.requests("/files/video.bin").await - before,
        1,
        "the two resumes made one request for the file"
    );
    let path = PathBuf::from(done.file_path.unwrap());
    assert_eq!(std::fs::metadata(&path).unwrap().len(), size);
    assert!(is_mock_content(&path), "byte-exact");
}

/// A `downloads.remove {deleteFile: true}` whose transfer does not stop in
/// time answers Timeout and deletes nothing; once the transfer has stopped,
/// the row is still there with its `.part`, and a second remove deletes both.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_remove_that_times_out_leaves_the_row_and_its_part_alone() {
    let c = ctx().await;
    iptv_core::downloads::set_rate_limit(&c.state, Some(2 * MIB));
    iptv_core::downloads::set_stop_timeout(&c.state, Some(Duration::from_millis(300)));
    let d = c.start("src", "1", &c.srv.url("/files/video.bin")).await;
    let file_path = d.file_path.clone().expect("destination reserved at start");
    c.wait_until(d.id, "made progress", |d| d.bytes_downloaded >= 256 * 1024)
        .await;

    let lock = hold_write_lock(&c.state, Duration::from_millis(1500));
    let err = c
        .call("downloads.remove", json!({"id": d.id, "deleteFile": true}))
        .await
        .expect_err("remove must time out while the transfer cannot stop");
    assert_eq!(err.code, RpcErrorCode::Timeout, "{err:?}");
    assert!(
        c.list().await.iter().any(|r| r.id == d.id),
        "the row stays listed"
    );
    assert!(part_of(&file_path).is_file(), "the .part stays on disk");
    lock.join().unwrap();

    // The transfer stops once it can save its state: still there, kept.
    let stopped = c
        .wait_until(d.id, "stopped", |d| d.status == DownloadStatus::Paused)
        .await;
    assert_eq!(stopped.file_path.as_deref(), Some(file_path.as_str()));
    assert!(part_of(&file_path).is_file(), "the .part survives the stop");

    c.ok("downloads.remove", json!({"id": d.id, "deleteFile": true}))
        .await;
    let err = c
        .call("downloads.get", json!({"id": d.id}))
        .await
        .expect_err("the row is gone");
    assert_eq!(err.code, RpcErrorCode::NotFound, "{err:?}");
    assert!(!part_of(&file_path).exists(), "the .part is deleted");
}

/// The sidecar a paused split download leaves next to its `.part` names
/// no URL: not the scheme, the address, the path or the secrets in the
/// query.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn the_ranges_sidecar_of_a_split_download_never_stores_the_url() {
    let c = ctx().await;
    // An account allowing three leaves downloads two: the file splits.
    c.limit("src", 3).await;
    let size = 24 * MIB;
    let url = c.srv.url(&format!(
        "/files/video.bin?size={size}&kbps=2048&username={USER}&password={PASS}&token={TOKEN}"
    ));
    let d = c.start("src", "1", &url).await;
    c.wait_until(d.id, "used two connections", |d| {
        d.connections == Some(2) && d.bytes_downloaded > (2 * MIB) as i64
    })
    .await;
    c.ok("downloads.pause", json!({"id": d.id})).await;
    let paused = c
        .wait_until(d.id, "paused", |d| d.status == DownloadStatus::Paused)
        .await;
    let file_path = paused.file_path.unwrap();
    let raw = std::fs::read_to_string(ranges_of(&file_path)).expect("the split left a sidecar");
    let parsed: Value = serde_json::from_str(&raw).expect("the sidecar is JSON");
    assert!(
        parsed["segments"].as_array().is_some_and(|s| s.len() >= 2),
        "a sidecar of a split: {raw}"
    );

    let authority = format!("127.0.0.1:{}", c.srv.port);
    let mut found = url_pieces_in(&raw, &["/files/video.bin", authority.as_str()]);
    if raw.to_ascii_lowercase().contains("http") {
        found.push("http".into());
    }
    assert!(found.is_empty(), "the sidecar names {found:?}: {raw}");
}

/// Downloads that fail on a 404, a 401, an Xtream-style path the panel
/// refuses, a URL with user-info credentials and a refused connection store
/// messages that name none of the URL's secrets, its path or any URL.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_failed_download_stores_no_url_or_credentials_in_its_message() {
    let c = ctx().await;
    // A refused connection is an outage: the row waits for its source,
    // then fails (shortened here).
    iptv_core::downloads::set_wait_timing(
        &c.state,
        Duration::from_millis(100),
        Duration::from_millis(1500),
    );
    let closed = {
        let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        l.local_addr().unwrap().port()
    };
    let mock_authority = format!("127.0.0.1:{}", c.srv.port);
    let query = format!("username={USER}&password={PASS}&token={TOKEN}");
    let cases = [
        (
            "404",
            c.srv.url(&format!("/fail/404.m3u?{query}")),
            "/fail/404.m3u",
        ),
        (
            "401",
            c.srv.url(&format!("/fail/401.m3u?{query}")),
            "/fail/401.m3u",
        ),
        (
            "xtream-auth",
            c.srv
                .url(&format!("/xtream/movie/{USER}/{PASS}/7.mp4?token={TOKEN}")),
            "/xtream/movie/",
        ),
        (
            "user-info",
            format!("http://{USER}:{PASS}@{mock_authority}/fail/401.m3u?token={TOKEN}"),
            "/fail/401.m3u",
        ),
        (
            "refused",
            format!("http://127.0.0.1:{closed}/movie/{USER}/{PASS}/7.mp4?token={TOKEN}"),
            "/movie/",
        ),
    ];
    let mut rows = Vec::new();
    for (name, url, path) in &cases {
        let d = c.start("src", name, url).await;
        rows.push((*name, d.id, *path));
    }
    for (name, id, path) in rows {
        let failed = c
            .wait_until(id, "failed", |d| d.status == DownloadStatus::Failed)
            .await;
        let stored = c
            .stored_error(id)
            .await
            .unwrap_or_else(|| panic!("{name}: a failed row stores its reason"));
        let found = url_pieces_in(&stored, &[path]);
        assert!(
            found.is_empty(),
            "{name}: the message names {found:?}: {stored}"
        );
        assert_eq!(failed.error_message.as_deref(), Some(stored.as_str()));
    }
}

/// With "Use mirrors" off, a queued row whose title has an equivalent copy
/// on a source with room stays queued on its own source even though
/// equivalent copies are allowed; turning mirrors on spreads it there.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn allowing_equivalent_copies_does_nothing_while_mirrors_are_off() {
    let c = ctx().await;
    const SIZE: u64 = 4 * MIB;
    let files = [1, 2];
    // "ea" reports one connection; "eb" has room for one more file.
    let a = Panel::spawn(7).await;
    a.set_reported(1);
    add_xtream_source(&c.state, "ea", &a).await;
    let b = Panel::spawn(7).await;
    b.set_reported(1);
    b.set_enforced(1);
    add_xtream_source(&c.state, "eb", &b).await;
    for f in files {
        for (panel, source) in [(&a, "ea"), (&b, "eb")] {
            panel.file(f, SIZE, 256);
            add_movie(&c.state, source, f, &format!("Movie {f}"), None, "mp4").await;
        }
    }
    let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
    let record = MirrorRecord {
        version: 1,
        fingerprint: Some(Fingerprint {
            total: SIZE as i64,
            validator: None,
            samples: ["a".repeat(64), "b".repeat(64), "c".repeat(64)],
            checked_at: now.clone(),
        }),
        verdicts: vec![VerdictEntry {
            copy: CopyRef::new(movie_ref("eb", 2), None),
            verdict: Verdict::Equivalent,
            total: Some(SIZE as i64),
            validator: None,
            checked_at: now,
        }],
        copy: CopyRef::new(movie_ref("ea", 2), None),
    };
    c.state
        .db_write(move |conn| write_record(conn, &mirror_key(&record.copy), &record))
        .await
        .unwrap();
    {
        let mut s = c.state.settings.write();
        s.download_use_mirrors = false;
        s.download_allow_equivalent = true;
    }

    let first = c.start("ea", "1", &a.movie_url(1)).await;
    c.wait_until(first.id, "started", |d| {
        d.status == DownloadStatus::Downloading
    })
    .await;
    let second = c.start("ea", "2", &a.movie_url(2)).await;
    // An empty playback report pumps the queue.
    iptv_core::downloads::set_playback(&c.state, "nobody", Vec::new()).await;
    tokio::time::sleep(Duration::from_millis(1500)).await;
    let d = c.get(second.id).await;
    assert_eq!(
        (d.status, d.origin.clone(), d.served_by.clone()),
        (DownloadStatus::Queued, None, None),
        "mirrors off: the row waits for its own source"
    );

    // Mirrors on: the fresh row starts on the equivalent copy.
    c.state.settings.write().download_use_mirrors = true;
    iptv_core::downloads::set_playback(&c.state, "nobody", Vec::new()).await;
    let d = c
        .wait_until(second.id, "spread", |d| {
            d.status == DownloadStatus::Downloading
        })
        .await;
    assert_eq!(d.served_by.as_deref(), Some("eb"));
    assert_eq!(d.origin, Some(CopyRef::new(movie_ref("eb", 2), None)));
    c.ok("downloads.cancel", json!({"id": second.id})).await;
    c.ok("downloads.cancel", json!({"id": first.id})).await;
}
