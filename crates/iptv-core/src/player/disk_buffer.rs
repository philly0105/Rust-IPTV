//! Embedded mpv's stream buffer on disk instead of in memory.
//!
//! mpv writes packets to an append-only file it deletes when the item closes
//! (also when mpv is killed). The file never shrinks while an item plays, so
//! [`watch`] ends it for a channel left on for hours or a disk that fills up:
//! mpv then goes on in memory with the limits it had before this existed.

use super::args::is_local_file;
use super::ipc::MpvClient;
use crate::model::PlayerSource;
use crate::recording::engine::free_bytes;
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

const GIB: u64 = 1024 * 1024 * 1024;

/// Free space an item needs to start buffering on disk.
const START_FREE: u64 = 20 * GIB;

/// Free space for a film in a separate mpv: nothing here can end its file, so
/// the longest film in the highest quality has to fit.
const EXTERNAL_FREE: u64 = 100 * GIB;

/// How far ahead a separate mpv reads: about its 150 MiB in memory at 4 Mbit/s.
const EXTERNAL_AHEAD_SECS: u32 = 300;

/// Below this much free space a buffer on disk stops growing.
const KEEP_FREE: u64 = 10 * GIB;

/// Largest buffer file of a live stream (about 7 hours at 6 Mbit/s). A movie
/// ends by itself.
const LIVE_MAX: u64 = 20 * GIB;

/// How often the file is checked: 25 Mbit/s writes about 50 MB in between.
const CHECK_EVERY: Duration = Duration::from_secs(15);

/// The folder a running mpv was given for its buffer file.
#[derive(Debug, Clone)]
pub struct DiskBuffer {
    dir: PathBuf,
}

impl DiskBuffer {
    /// Gives a freshly started mpv the folder. `None` leaves the buffer to
    /// mpv: not Windows, an mpv too old for the option, or a user whose own
    /// configuration already turns the disk cache on.
    pub async fn prepare(client: &MpvClient, data_dir: &Path) -> Option<Self> {
        if !cfg!(windows) || client.get_property("cache-on-disk").await.ok()? != json!(false) {
            return None;
        }
        let dir = data_dir.join("tmp").join("player");
        if let Err(error) = std::fs::create_dir_all(&dir) {
            tracing::warn!(%error, "no folder for the player's buffer; keeping it in memory");
            return None;
        }
        let path = json!(dir.to_string_lossy());
        if let Err(error) = client.set_property("demuxer-cache-dir", path).await {
            tracing::info!(%error, "this mpv takes no buffer folder; keeping it in memory");
            return None;
        }
        Some(Self { dir })
    }

    /// The disk has room for another item. Unknown free space counts as none.
    pub fn has_room(&self) -> bool {
        free_bytes(&self.dir).is_some_and(|free| free >= START_FREE)
    }
}

/// Turns the disk cache of a separate mpv on for a film from the network
/// (298 to 94 MB with a 25 Mbit/s stream). The file goes to mpv's own cache
/// folder and away with mpv. Not for live: nothing here can end the file of a
/// channel left on for days. First of the arguments, so the user's own win.
pub fn for_external(args: &mut Vec<String>, source: &PlayerSource, data_dir: &Path) {
    let film = !source.is_live && !source.is_radio && !is_local_file(&source.url);
    if cfg!(windows) && film && free_bytes(data_dir).is_some_and(|f| f >= EXTERNAL_FREE) {
        args.insert(0, "--cache-on-disk=yes".into());
        args.insert(1, format!("--cache-secs={EXTERNAL_AHEAD_SECS}"));
    }
}

/// The buffer file has to stop growing.
fn full(file: u64, free: Option<u64>, is_live: bool) -> bool {
    (is_live && file >= LIVE_MAX) || free.is_none_or(|f| f < KEEP_FREE)
}

/// Checks the current item's buffer file until it has to end, or the task is
/// aborted by the next item.
pub async fn watch(client: Arc<MpvClient>, disk: DiskBuffer, is_live: bool) {
    loop {
        tokio::time::sleep(CHECK_EVERY).await;
        let file = match client.get_property("demuxer-cache-state").await {
            Ok(state) => state
                .get("file-cache-bytes")
                .and_then(Value::as_u64)
                .unwrap_or(0),
            Err(_) if client.is_closed() => return,
            Err(_) => 0,
        };
        if !full(file, free_bytes(&disk.dir), is_live) {
            continue;
        }
        tracing::info!(file, is_live, "player buffer goes on in memory");
        if is_live {
            let _ = client
                .set_property("demuxer-max-back-bytes", json!("256MiB"))
                .await;
        }
        if let Err(error) = client.set_property("cache-on-disk", json!(false)).await {
            tracing::warn!(%error, "could not end the player's buffer file");
        }
        return;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_live_buffer_ends_at_its_cap_and_any_buffer_on_a_filling_disk() {
        let roomy = Some(100 * GIB);
        assert!(!full(LIVE_MAX - 1, roomy, true));
        assert!(full(LIVE_MAX, roomy, true));
        assert!(!full(60 * GIB, roomy, false), "a long movie keeps its file");
        assert!(full(1, Some(KEEP_FREE - 1), false));
        assert!(full(1, None, false), "unknown free space");
    }
}
