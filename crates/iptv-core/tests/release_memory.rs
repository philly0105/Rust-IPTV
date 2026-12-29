//! The web server gives freed memory back to the system once the database has
//! gone quiet. glibc alone keeps it: blocks still in use lie between the freed
//! ones. In its own file because it reads the memory of the whole process.

#![cfg(all(target_os = "linux", target_env = "gnu"))]

use iptv_core::events::NoopSink;
use iptv_core::AppState;
use std::sync::Arc;
use std::time::{Duration, Instant};

const MB: usize = 1024 * 1024;

fn resident() -> usize {
    memory_stats::memory_stats().unwrap().physical_mem
}

#[tokio::test]
async fn a_quiet_server_returns_freed_memory() {
    let tmp = tempfile::tempdir().unwrap();
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();

    // 64 MB in blocks too small to be mapped on their own, each followed by a
    // small one that stays.
    let (freed, kept): (Vec<_>, Vec<_>) = (0..1024)
        .map(|_| (vec![1u8; 64 * 1024], vec![1u8; 2048]))
        .unzip();
    drop(freed);
    let before = resident();

    // The task that waits for the database to be used misses a call that ends
    // before it first ran; in the app the next call wakes it.
    tokio::time::sleep(Duration::from_millis(100)).await;
    state.db_call(|_| Ok(())).await.unwrap();
    let deadline = Instant::now() + Duration::from_secs(20);
    while resident() + 48 * MB > before {
        assert!(
            Instant::now() < deadline,
            "{} MB before, {} MB after",
            before / MB,
            resident() / MB
        );
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    drop(kept);
}
