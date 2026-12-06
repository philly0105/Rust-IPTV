//! Download manager and My Videos (`downloads.*` / `myvideos.*` commands,
//! `downloads` table).
//!
//! - [`manager`]: FIFO queue runtime in `state.extensions["downloads"]`,
//!   per-source connection budgets, per-task stop tokens.
//! - [`transfer`]: streaming GET with source headers, Range resume validated
//!   by ETag/Last-Modified (`resume_validator`), in-task retry with backoff,
//!   throttled `downloads.progress` events.
//! - [`segments`]: one file over up to 8 Range connections, from its own
//!   source and identical copies, with a version 2 ranges sidecar next to
//!   the `.part`.
//! - [`naming`]: Windows-safe names, atomic numbered `.part` reservation,
//!   finalize without overwrite.
//! - [`store`]: SQL for the `downloads` table.
//! - [`shared`]: sample windows, `app_state` record keys, and
//!   [`shared::resolve`] (the stream URL of any copy of a title).
//! - [`mirrors`]: identical copies on other sources.
//! - [`probe`]: connection limits learned by probing a panel.

pub mod manager;
pub mod mirrors;
pub mod naming;
pub mod probe;
pub mod rpc;
pub mod segments;
pub mod shared;
pub mod store;
pub mod transfer;

use crate::error::{CoreError, CoreResult};
use crate::model::{
    ContentType, Download, DownloadStatus, ItemRef, PlayerKind, PlayerSource, RequestHeaders,
    SourceConnectionLimit, TransferStats,
};
use crate::state::AppState;
use manager::{StopReason, Stopped};
use std::path::{Path, PathBuf};
use std::sync::Arc;

pub use manager::{DownloadManager, MAX_CONCURRENT};

/// Restores the queue: rows left `downloading` by a previous run become
/// `queued`, then every queued row is scheduled in the saved order (see
/// [`restore_order`]).
pub async fn init(state: Arc<AppState>) -> CoreResult<()> {
    let (requeued, queued) = state
        .db_call(|c| {
            let n = store::requeue_interrupted(c)?;
            let queued = store::ids_with_status(c, DownloadStatus::Queued)?;
            Ok((n, restore_order(queued, &store::load_queue_order(c)?)))
        })
        .await?;
    manager::bind(&state);
    manager::spawn_order_writer(&state);
    if requeued > 0 {
        tracing::info!(requeued, "interrupted downloads re-queued");
    }
    for (id, source) in &queued {
        manager::enqueue(&state, *id, source);
    }
    if !queued.is_empty() {
        notify(&state);
    }
    Ok(())
}

/// `queued` (oldest first) in the order the last run left them: the saved
/// order (running ids first, then the queue, so "Download next" and resumed
/// rows keep their place), then rows it does not list in creation order.
fn restore_order<T>(mut queued: Vec<(i64, T)>, saved: &[i64]) -> Vec<(i64, T)> {
    let rank: std::collections::HashMap<i64, usize> =
        saved.iter().enumerate().map(|(i, id)| (*id, i)).collect();
    queued.sort_by_key(|(id, _)| rank.get(id).copied().unwrap_or(usize::MAX));
    queued
}

fn notify(state: &AppState) {
    state.emit("downloads.update", serde_json::json!({}));
}

/// Sets the in-memory global default (bytes/s; `None` = unlimited). Takes
/// effect on running transfers that inherit it at their next chunk. Used by
/// tests for deterministic pause points; does not persist or emit an event.
pub fn set_rate_limit(state: &AppState, bytes_per_second: Option<u64>) {
    state.settings.write().download_rate_limit_bps = bytes_per_second.unwrap_or(0);
}

/// Maximum accepted cap: 1 GiB/s. Zero means unlimited.
pub const MAX_RATE_LIMIT_BPS: u64 = 1024 * 1024 * 1024;

pub fn validate_rate_limit(bps: u64) -> CoreResult<()> {
    if bps > MAX_RATE_LIMIT_BPS {
        return Err(CoreError::invalid(
            "Download speed must be between 0 and 1073741824 bytes/s (0 means unlimited)",
        ));
    }
    Ok(())
}

/// Persists an override and applies it to an active transfer without restarting it.
pub async fn set_download_rate_limit(
    state: &Arc<AppState>,
    id: i64,
    bps: Option<u64>,
) -> CoreResult<()> {
    if let Some(bps) = bps {
        validate_rate_limit(bps)?;
    }
    let mgr = manager::manager(state);
    state
        .db_write(move |c| {
            store::set_rate_limit(c, id, bps)?;
            mgr.set_download_rate_limit(id, bps);
            Ok(())
        })
        .await?;
    notify(state);
    Ok(())
}

/// Overrides how long pause/cancel/remove wait for a running transfer to stop
/// before answering `Timeout` (`None` = 15 s). Test hook; not a C4 command.
pub fn set_stop_timeout(state: &AppState, timeout: Option<std::time::Duration>) {
    manager::manager(state).set_stop_timeout(timeout);
}

/// Overrides how long a transfer waits for the response head and for each
/// body chunk before it reconnects (`None` = 15 s and 20 s). Test hook; not a
/// C4 command.
pub fn set_idle_timeout(state: &AppState, timeout: Option<std::time::Duration>) {
    manager::manager(state).set_idle_timeout(timeout);
}

/// Shortens the waits after a source refused or failed a download: the
/// first backoff step (`base`, 15 s otherwise) and how long a row waits
/// before it fails (`limit`, 2 h otherwise). Test hook; not a C4 command.
pub fn set_wait_timing(state: &AppState, base: std::time::Duration, limit: std::time::Duration) {
    manager::manager(state).set_wait_timing(base, limit);
}

/// Shortens how long a `downloads.playback` report counts unless renewed
/// (90 s otherwise). Test hook; not a C4 command.
pub fn set_playback_lease(state: &AppState, lease: std::time::Duration) {
    manager::manager(state).set_playback_lease(lease);
}

/// Makes the downloads folder act as one that cannot leave holes (FAT,
/// exFAT), so files keep one connection. Test hook; not a C4 command.
pub fn set_no_holes(state: &AppState, on: bool) {
    manager::manager(state).set_no_holes(on);
}

/// Makes every sidecar save of a split download take `extra` longer, the
/// way a slow disk's sync does. Test hook; not a C4 command.
pub fn set_slow_sync(state: &AppState, extra: std::time::Duration) {
    manager::manager(state).set_slow_sync(extra);
}

/// `downloads.playback`: what one player plays now (see
/// [`manager::set_playback`]).
pub async fn set_playback(state: &Arc<AppState>, client: &str, sources: Vec<String>) {
    manager::set_playback(state, client, sources).await;
}

/// See [`manager::open_stream`].
pub use manager::{hold_recording, open_stream, RecordingHold, StreamHold};

/// Makes the next `failures` queued -> downloading claims fail, and an id
/// whose claims all failed come back after `retry` (30 s otherwise). Test
/// hook; not a C4 command.
pub fn fail_next_claims(state: &AppState, failures: u32, retry: std::time::Duration) {
    manager::manager(state).fail_next_claims(failures, retry);
}

/// Sets how split transfers ramp: how long an added connection has to
/// raise the speed (`gain_window`, 1 s otherwise) and when the slowest one
/// is replaced (`recycle_after`, 10 s otherwise). Test hook; not a C4
/// command.
pub fn set_ramp_timing(
    state: &AppState,
    gain_window: std::time::Duration,
    recycle_after: std::time::Duration,
) {
    manager::manager(state).set_ramp_timing(gain_window, recycle_after);
}

/// Sets how connection-limit probes pace themselves: how long each extra
/// connection is held (`step`, 3 s otherwise) and when a learned limit is
/// tested again (`retest_after`, 7 days otherwise). Test hook; not a C4
/// command.
pub fn set_probe_timing(
    state: &AppState,
    step: std::time::Duration,
    retest_after: std::time::Duration,
) {
    manager::manager(state).set_probe_timing(step, retest_after);
}

/// Moves `source_id`'s probe record `by` into the past, so a probe can be
/// due again. Test hook; not a C4 command.
pub async fn age_connection_limit(
    state: &Arc<AppState>,
    source_id: &str,
    by: std::time::Duration,
) -> CoreResult<()> {
    probe::age(state, source_id, by).await
}

/// Every source's connection limit as downloads see it (what
/// `downloads.connectionLimits` answers).
pub async fn connection_limits(state: &Arc<AppState>) -> CoreResult<Vec<SourceConnectionLimit>> {
    probe::list(state).await
}

/// The latest breakdown of running download `id` (what `downloads.stats`
/// answers).
pub fn transfer_stats(state: &AppState, id: i64) -> Option<TransferStats> {
    manager::manager(state).transfer_stats(id)
}

/// Makes DNS lookups of a host answer fixed addresses. Test hook; not a C4
/// command.
pub use crate::http::set_dns_override;

/// Public view of a row: live byte count for running transfers and derived
/// `fileAvailable`.
fn present(state: &AppState, mut d: Download) -> Download {
    let m = manager::manager(state);
    if let Some(bytes) = m.live_bytes(d.id) {
        d.bytes_downloaded = bytes;
    }
    if d.status == DownloadStatus::Queued {
        d.waiting = m.waiting(d.id);
    }
    d.connections = m.connections(d.id);
    d.sources = m.sources_in_use(d.id);
    d.served_by = m.served_by(d.id);
    d.stats = m.transfer_stats(d.id);
    store::derive_availability(&mut d);
    d
}

/// [`present`] for a list. The files are checked on the blocking pool: a
/// stat of a file on a sleeping disk would hold up a runtime worker.
async fn present_all(
    state: &Arc<AppState>,
    rows: Vec<store::DownloadRow>,
) -> CoreResult<Vec<Download>> {
    let mut list: Vec<Download> = tokio::task::spawn_blocking(move || {
        rows.into_iter()
            .map(|r| {
                let mut d = r.download;
                store::derive_availability(&mut d);
                d
            })
            .collect::<Vec<_>>()
    })
    .await?;
    let m = manager::manager(state);
    for d in &mut list {
        if let Some(bytes) = m.live_bytes(d.id) {
            d.bytes_downloaded = bytes;
        }
        if d.status == DownloadStatus::Queued {
            d.waiting = m.waiting(d.id);
        }
        d.connections = m.connections(d.id);
        d.sources = m.sources_in_use(d.id);
        d.served_by = m.served_by(d.id);
        d.stats = m.transfer_stats(d.id);
    }
    Ok(list)
}

/// Every download, newest first, without the titles parental hide mode hides.
pub async fn list(state: &Arc<AppState>) -> CoreResult<Vec<Download>> {
    let hide = crate::parental::hide_filter(state).await?;
    let rows = state.db_call(move |c| store::list(c, false, hide)).await?;
    present_all(state, rows).await
}

/// Completed downloads (My Videos), most recently completed first, without
/// the titles parental hide mode hides.
pub async fn list_completed(state: &Arc<AppState>) -> CoreResult<Vec<Download>> {
    let hide = crate::parental::hide_filter(state).await?;
    let rows = state.db_call(move |c| store::list(c, true, hide)).await?;
    present_all(state, rows).await
}

/// One download.
pub async fn get(state: &Arc<AppState>, id: i64) -> CoreResult<Download> {
    let row = state.db_call(move |c| store::get(c, id)).await?;
    Ok(present(state, row.download))
}

/// `downloads.start` input.
#[derive(Debug, Clone, Default)]
pub struct StartRequest {
    pub item_ref: Option<ItemRef>,
    pub episode_id: Option<String>,
    pub title: String,
    pub subtitle: Option<String>,
    pub url: String,
    pub headers: Option<RequestHeaders>,
    pub poster_url: Option<String>,
    pub file_name_hint: Option<String>,
    pub duration_seconds: Option<i64>,
}

/// Scheme check everywhere; in server mode also the SSRF guard, trusting
/// only the item's source's own `host:port`.
async fn validate_url(state: &AppState, url: &str, source_id: &str) -> CoreResult<()> {
    let parsed = url::Url::parse(url.trim())
        .map_err(|_| CoreError::Invalid("The download URL is not a valid address.".into()))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(CoreError::Invalid(format!(
                "Only http and https downloads are supported (got {other})."
            )))
        }
    }
    if crate::http::is_server_mode(state) {
        let trusted = crate::http::source_authority(state, source_id).await?;
        crate::http::check_fetch(state, url, trusted.as_ref()).await?;
    }
    Ok(())
}

/// Starts (or reuses) the download for an item.
///
/// - queued / downloading / paused rows are returned unchanged;
/// - completed rows whose file still exists are returned unchanged;
/// - failed, canceled, and completed-but-missing rows lose any retained
///   `.part` and restart as a fresh transfer under the same id.
///
/// The destination `.part` is reserved before returning, so two downloads
/// with the same name get `name.ext` and `name (1).ext` deterministically.
pub async fn start(state: &Arc<AppState>, req: StartRequest) -> CoreResult<Download> {
    let item_ref = req
        .item_ref
        .clone()
        .ok_or_else(|| CoreError::Invalid("ref is required".into()))?;
    validate_url(state, &req.url, &item_ref.source_id).await?;
    let title = req.title.trim().to_string();
    if title.is_empty() {
        return Err(CoreError::Invalid("A download needs a title.".into()));
    }
    let dir = state.downloads_dir();
    let source_id = item_ref.source_id.clone();
    let headers = req.headers.clone().unwrap_or_default();
    let episode_id = req.episode_id.clone().filter(|e| !e.is_empty());

    let (id, fresh) = state
        .db_call(move |conn| -> CoreResult<(i64, bool)> {
            // One transaction: when reserving the destination fails (disk
            // full, permissions) the row is not left queued with no file.
            let tx = conn.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
            let c: &rusqlite::Connection = &tx;
            let new = store::NewDownload {
                item_ref: &item_ref,
                episode_id: episode_id.as_deref(),
                title: &title,
                subtitle: req.subtitle.as_deref(),
                url: req.url.trim(),
                poster_url: req.poster_url.as_deref(),
                headers: &headers,
                duration_seconds: req.duration_seconds.filter(|s| *s > 0),
            };
            let id = match store::find_by_ref(c, &item_ref, episode_id.as_deref())? {
                Some(existing) => {
                    let mut d = existing.download.clone();
                    store::derive_availability(&mut d);
                    let keep = match d.status {
                        DownloadStatus::Queued
                        | DownloadStatus::Downloading
                        | DownloadStatus::Paused => true,
                        DownloadStatus::Completed => d.file_available == Some(true),
                        DownloadStatus::Failed | DownloadStatus::Canceled => false,
                    };
                    if keep {
                        // A queued row the manager does not hold (an earlier
                        // start failed after writing it) is queued again;
                        // enqueue ignores rows it already tracks.
                        return Ok((d.id, d.status == DownloadStatus::Queued));
                    }
                    if d.status != DownloadStatus::Completed {
                        if let Some(p) = d.file_path.as_deref() {
                            segments::remove_part(&naming::part_path(Path::new(p)))?;
                        }
                    }
                    store::reset(c, d.id, &new)?;
                    d.id
                }
                None => store::insert(c, &new)?,
            };
            // Reserve the destination now and persist it before any transfer.
            std::fs::create_dir_all(&dir).map_err(|e| {
                CoreError::Io(std::io::Error::new(
                    e.kind(),
                    format!("cannot create downloads folder {}: {e}", dir.display()),
                ))
            })?;
            let name = naming::build_file_name(
                new.title,
                new.subtitle,
                new.url,
                req.file_name_hint.as_deref(),
            );
            let held = store::held_paths(c, id)?;
            let r = naming::reserve(&dir, &name, |p| held.contains(p))?;
            store::set_destination(c, id, &r.file_name, &r.final_path.to_string_lossy())?;
            tx.commit()?;
            Ok((id, true))
        })
        .await?;
    if fresh {
        manager::enqueue(state, id, &source_id);
        notify(state);
    }
    get(state, id).await
}

fn conflict(d: &Download, action: &str) -> CoreError {
    CoreError::Conflict(format!(
        "Cannot {action} a download that is {}.",
        d.status.as_str()
    ))
}

/// Pauses a queued or running download (keeps the `.part`). Idempotent.
pub async fn pause(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    let d = get(state, id).await?;
    match d.status {
        DownloadStatus::Paused => return Ok(()),
        DownloadStatus::Queued | DownloadStatus::Downloading => {}
        _ => return Err(conflict(&d, "pause")),
    }
    match manager::manager(state).stop(id, StopReason::Pause) {
        Stopped::Running(rx) => {
            manager::wait_stopped(state, rx).await?;
            // A run whose claim never went through stopped with the row
            // still `queued` (a no-op when the run saved `paused`, and left
            // alone once the row is queued again).
            if !manager::manager(state).is_tracked(id) {
                let paused = state
                    .db_call(move |c| {
                        store::transition(
                            c,
                            id,
                            &[DownloadStatus::Queued],
                            DownloadStatus::Paused,
                            None,
                        )
                    })
                    .await?;
                if paused {
                    notify(state);
                }
            }
        }
        Stopped::Dequeued | Stopped::Idle => {
            state
                .db_call(move |c| {
                    store::transition(
                        c,
                        id,
                        &[DownloadStatus::Queued, DownloadStatus::Downloading],
                        DownloadStatus::Paused,
                        None,
                    )
                })
                .await?;
            notify(state);
        }
    }
    Ok(())
}

/// Puts a paused (or failed) download back in the queue; it continues from
/// its `.part` via HTTP Range. Idempotent for queued/running rows.
pub async fn resume(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    let d = get(state, id).await?;
    match d.status {
        DownloadStatus::Queued | DownloadStatus::Downloading => {
            if d.status == DownloadStatus::Queued {
                manager::enqueue(state, id, &d.item_ref.source_id);
            }
            Ok(())
        }
        DownloadStatus::Paused | DownloadStatus::Failed => requeue(state, &d).await,
        _ => Err(conflict(&d, "resume")),
    }
}

/// Retries a failed, canceled, or paused download. A retained `.part`
/// resumes; otherwise the transfer starts from zero. A completed download
/// whose file is gone (deleted, moved, replaced by a non-file) downloads
/// again under the same id and name; its old path is never touched. A
/// completed download whose file is still there is refused.
pub async fn retry(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    let d = get(state, id).await?;
    match d.status {
        DownloadStatus::Failed | DownloadStatus::Canceled | DownloadStatus::Paused => {
            requeue(state, &d).await
        }
        DownloadStatus::Queued | DownloadStatus::Downloading => Ok(()),
        DownloadStatus::Completed if d.file_available == Some(true) => Err(CoreError::Conflict(
            "This download is complete and its file is still in place.".into(),
        )),
        DownloadStatus::Completed => {
            let claimed = state
                .db_call(move |c| store::restart_completed(c, id))
                .await?;
            if claimed {
                tracing::info!(
                    id,
                    "completed download's file is missing; downloading again"
                );
                manager::enqueue(state, id, &d.item_ref.source_id);
                notify(state);
            }
            Ok(())
        }
    }
}

async fn requeue(state: &Arc<AppState>, d: &Download) -> CoreResult<()> {
    let id = d.id;
    // Conditional claim: two rapid clicks can never start two transfers.
    let claimed = state
        .db_call(move |c| {
            store::transition(
                c,
                id,
                &[
                    DownloadStatus::Paused,
                    DownloadStatus::Failed,
                    DownloadStatus::Canceled,
                ],
                DownloadStatus::Queued,
                None,
            )
        })
        .await?;
    if claimed {
        // Ahead of downloads queued since it was paused or failed.
        manager::enqueue_front(state, id, &d.item_ref.source_id);
        notify(state);
    }
    Ok(())
}

/// Moves a queued download to the front of the queue ("Download next"), so
/// it takes the next free slot. A row waiting for its source after an
/// outage or a refusal is tried again now. Running rows are left alone.
pub async fn prioritize(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    let d = get(state, id).await?;
    match d.status {
        DownloadStatus::Queued => {
            manager::manager(state).unblock(&d.item_ref.source_id);
            manager::enqueue_front(state, id, &d.item_ref.source_id);
            Ok(())
        }
        DownloadStatus::Downloading => Ok(()),
        _ => Err(conflict(&d, "move ahead")),
    }
}

/// Cancels a download and deletes its `.part`. Completed rows are refused
/// (use remove). Idempotent for canceled rows.
pub async fn cancel(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    let mut d = get(state, id).await?;
    match d.status {
        DownloadStatus::Canceled => {
            // Retry a cleanup that failed earlier (locked file).
            cleanup_part(state, &d).await?;
            return Ok(());
        }
        DownloadStatus::Completed => return Err(conflict(&d, "cancel")),
        _ => {}
    }
    if let Stopped::Running(rx) = manager::manager(state).stop(id, StopReason::Cancel) {
        manager::wait_stopped(state, rx).await?;
        // A run whose claim never went through stopped with the row still
        // `queued`: it is canceled here, like a row that never ran.
        d = get(state, id).await?;
        if d.status != DownloadStatus::Queued || manager::manager(state).is_tracked(id) {
            return Ok(());
        }
    }
    cleanup_part(state, &d).await?;
    state
        .db_call(move |c| {
            store::clear_destination(c, id)?;
            store::finish(c, id, DownloadStatus::Canceled, 0, None)
        })
        .await?;
    notify(state);
    Ok(())
}

async fn cleanup_part(state: &Arc<AppState>, d: &Download) -> CoreResult<()> {
    let Some(p) = d.file_path.clone() else {
        return Ok(());
    };
    let id = d.id;
    let removed = tokio::task::spawn_blocking(move || {
        segments::remove_part(&naming::part_path(Path::new(&p)))
    })
    .await??;
    if removed {
        state
            .db_call(move |c| store::clear_destination(c, id))
            .await?;
    }
    Ok(())
}

/// Removes a download row. `delete_file` deletes the row's file: the `.part`
/// of an unfinished row, the media file of a completed one. Without it an
/// unfinished row's `.part` stays on disk (a new download reserves its own
/// `.part`, so the kept one is never reused or overwritten); a completed
/// row's leftover `.part` is always cleared. When a file cannot be deleted
/// (locked), the row stays so the user can retry.
pub async fn remove(state: &Arc<AppState>, id: i64, delete_file: bool) -> CoreResult<()> {
    let mut d = get(state, id).await?;
    if let Stopped::Running(rx) = manager::manager(state).stop(id, StopReason::Detach) {
        // On timeout the row and its files stay: deleting them under a
        // still-running task could orphan a recreated `.part`.
        manager::wait_stopped(state, rx).await?;
        d = get(state, id).await?;
    }
    let path = d.file_path.clone();
    let completed = d.status == DownloadStatus::Completed;
    tokio::task::spawn_blocking(move || -> CoreResult<()> {
        if let Some(p) = path.as_deref().map(Path::new) {
            if delete_file || completed {
                segments::remove_part(&naming::part_path(p))?;
            }
            if completed && delete_file {
                naming::remove_regular_file(p)?;
            }
        }
        Ok(())
    })
    .await??;
    state.db_call(move |c| store::delete(c, id)).await?;
    notify(state);
    Ok(())
}

/// Saves the offline playback position.
pub async fn set_position(state: &Arc<AppState>, id: i64, seconds: i64) -> CoreResult<()> {
    state
        .db_call(move |c| store::set_position(c, id, seconds))
        .await
}

/// Absolute path of a completed download whose file is available. Used by
/// `myvideos.playSource` and by the server's `GET /api/files/{id}`.
pub async fn completed_file(state: &Arc<AppState>, id: i64) -> CoreResult<PathBuf> {
    let d = get(state, id).await?;
    if d.status != DownloadStatus::Completed {
        return Err(CoreError::Conflict(format!(
            "Download {id} has not finished yet."
        )));
    }
    match (d.file_available, d.file_path) {
        (Some(true), Some(p)) => Ok(PathBuf::from(p)),
        _ => Err(CoreError::NotFound(
            "The downloaded file is missing. Download it again from My Videos.".into(),
        )),
    }
}

/// Player source for a completed download: on desktop the loopback proxy's
/// `.../files/{id}/media.<ext>` (the absolute path, which the UI converts with
/// `convertFileSrc`, when the proxy is not running), `/api/files/{id}` on the
/// server.
pub async fn play_source(state: &Arc<AppState>, id: i64) -> CoreResult<PlayerSource> {
    let path = completed_file(state, id).await?;
    let d = get(state, id).await?;
    let url = if state.is_desktop {
        crate::rpc::app::desktop_media_url(state, "files", &id.to_string(), &path)
            .unwrap_or_else(|| path.to_string_lossy().into_owned())
    } else {
        format!("/api/files/{id}")
    };
    Ok(PlayerSource {
        url,
        kind: PlayerKind::File,
        headers: None,
        title: d.title,
        subtitle: d.subtitle,
        poster_url: d.poster_url,
        item_ref: Some(d.item_ref),
        episode_id: d.episode_id,
        resume_seconds: (d.position_seconds > 0).then_some(d.position_seconds),
        is_live: false,
        is_radio: false,
    })
}

/// The provider stream for a catch-up transfer that has not finished yet.
/// Playback uses its own request so the growing `.part` never has to masquerade
/// as a seekable, complete file (which many MP4 players cannot read).
pub async fn active_play_source(state: &Arc<AppState>, id: i64) -> CoreResult<PlayerSource> {
    let row = state.db_call(move |c| store::get(c, id)).await?;
    let d = row.download;
    if d.item_ref.content_type != ContentType::Live
        || !d
            .episode_id
            .as_deref()
            .is_some_and(|e| e.starts_with("catchup:"))
    {
        return Err(CoreError::Conflict(
            "Only a catch-up download can be watched from this queue.".into(),
        ));
    }
    // The queue may finish between rendering its Watch button and the click.
    if d.status == DownloadStatus::Completed {
        return play_source(state, id).await;
    }
    if !matches!(
        d.status,
        DownloadStatus::Queued | DownloadStatus::Downloading | DownloadStatus::Paused
    ) {
        return Err(CoreError::Conflict(
            "This catch-up download is no longer available to watch.".into(),
        ));
    }
    Ok(PlayerSource {
        url: d.url,
        kind: PlayerKind::Direct,
        headers: (!row.headers.is_empty()).then_some(row.headers),
        title: d.title,
        subtitle: d.subtitle,
        poster_url: d.poster_url,
        item_ref: Some(d.item_ref),
        episode_id: d.episode_id,
        resume_seconds: (d.position_seconds > 0).then_some(d.position_seconds),
        is_live: false,
        is_radio: false,
    })
}

/// Effective downloads folder.
pub fn dir(state: &AppState) -> PathBuf {
    state.downloads_dir()
}

/// Why the downloads folder cannot change in server mode.
pub const SERVER_DIR_MESSAGE: &str = "The downloads folder cannot be changed from the browser. Set IPTV_DATA_DIR on the server instead (downloads go to <data dir>/downloads).";

/// Refuses in server mode (the folder is fixed to the data dir). Otherwise
/// validates that `path` is an absolute, existing, writable directory, then
/// stores it as `settings.downloadsDir` through [`crate::settings::modify`]
/// (an empty path resets to the default folder inside the data dir).
pub async fn set_dir(state: &Arc<AppState>, path: &str) -> CoreResult<()> {
    if crate::http::is_server_mode(state) {
        return Err(CoreError::Unsupported(SERVER_DIR_MESSAGE.into()));
    }
    let trimmed = path.trim().to_string();
    let value = if trimmed.is_empty() {
        None
    } else {
        let p = PathBuf::from(&trimmed);
        if !p.is_absolute() {
            return Err(CoreError::Invalid(
                "Choose a full folder path (for example C:\\Videos).".into(),
            ));
        }
        let probe_dir = p.clone();
        tokio::task::spawn_blocking(move || check_writable_dir(&probe_dir)).await??;
        Some(trimmed)
    };
    // Set on the settings as they are under the writer lock, so a
    // `settings.update` that lands while this call waits keeps its change.
    // No write and no event when nothing changed.
    crate::settings::modify(state, |s| s.downloads_dir = value).await?;
    Ok(())
}

fn check_writable_dir(p: &Path) -> CoreResult<()> {
    match std::fs::metadata(p) {
        Ok(m) if m.is_dir() => {}
        Ok(_) => {
            return Err(CoreError::Invalid(format!(
                "{} is a file, not a folder.",
                p.display()
            )))
        }
        Err(_) => {
            return Err(CoreError::NotFound(format!(
                "Folder {} does not exist. Create it or choose another.",
                p.display()
            )))
        }
    }
    let probe = p.join(format!(
        ".tsrust-write-test-{}",
        uuid::Uuid::new_v4().simple()
    ));
    match std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&probe)
    {
        Ok(f) => {
            drop(f);
            let _ = std::fs::remove_file(&probe);
            Ok(())
        }
        Err(e) => Err(CoreError::Invalid(format!(
            "Folder {} is not writable ({e}). Choose another folder.",
            p.display()
        ))),
    }
}

/// Opens the folder containing the download (selecting the file on Windows).
/// Desktop only.
pub async fn reveal(state: &Arc<AppState>, id: i64) -> CoreResult<()> {
    if !state.is_desktop {
        return Err(CoreError::Unsupported(
            "Showing files in a folder is only available in the desktop app.".into(),
        ));
    }
    let d = get(state, id).await?;
    let target = d.file_path.as_deref().map(PathBuf::from);
    let (dir, select) = match target {
        Some(final_path) => {
            let part = naming::part_path(&final_path);
            let existing = if naming::is_regular_file(&final_path) {
                Some(final_path.clone())
            } else if naming::is_regular_file(&part) {
                Some(part)
            } else {
                None
            };
            let dir = final_path
                .parent()
                .map(Path::to_path_buf)
                .unwrap_or_else(|| state.downloads_dir());
            (dir, existing)
        }
        None => (state.downloads_dir(), None),
    };
    if !dir.is_dir() {
        return Err(CoreError::NotFound(format!(
            "Folder {} no longer exists.",
            dir.display()
        )));
    }
    open_folder(&dir, select.as_deref())
}

pub(crate) fn open_folder(dir: &Path, select: Option<&Path>) -> CoreResult<()> {
    #[cfg(target_os = "windows")]
    let mut cmd = {
        let mut c = std::process::Command::new("explorer");
        match select {
            Some(file) => {
                use std::os::windows::process::CommandExt;
                c.raw_arg(format!("/select,\"{}\"", file.display()));
            }
            None => {
                c.arg(dir);
            }
        }
        c
    };
    #[cfg(target_os = "macos")]
    let mut cmd = {
        let mut c = std::process::Command::new("open");
        match select {
            Some(file) => c.arg("-R").arg(file),
            None => c.arg(dir),
        };
        c
    };
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let mut cmd = {
        let _ = select;
        let mut c = std::process::Command::new("xdg-open");
        c.arg(dir);
        c
    };
    cmd.spawn().map(|_| ()).map_err(CoreError::Io)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn restore_order_follows_the_saved_order_then_creation_order() {
        // 7 was moved to the front ("Download next"), 3 was running; 9 and
        // 10 are not in the saved order (queued after the last save).
        let ids = |v: Vec<(i64, ())>| v.into_iter().map(|(id, _)| id).collect::<Vec<_>>();
        let queued: Vec<(i64, ())> = [3, 5, 7, 9, 10].map(|id| (id, ())).to_vec();
        assert_eq!(
            ids(restore_order(queued.clone(), &[3, 7, 5])),
            vec![3, 7, 5, 9, 10]
        );
        // Saved ids that are no longer queued are skipped.
        assert_eq!(
            ids(restore_order(queued.clone(), &[1, 7, 2])),
            vec![7, 3, 5, 9, 10]
        );
        assert_eq!(ids(restore_order(queued.clone(), &[])), ids(queued));
    }
}
