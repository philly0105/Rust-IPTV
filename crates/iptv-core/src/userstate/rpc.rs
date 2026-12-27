//! `favorites.*`, `recent.*` and `positions.*` RPC commands.

use super::PositionInput;
use crate::error::RpcError;
use crate::model::{FavoriteEntry, ItemRef, ItemSnapshot, PlaybackPosition, RecentEntry};
use crate::rpc::RpcRouter;
use serde::{Deserialize, Serialize};

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct SourceFilter {
    source_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefSnapshot {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    snapshot: ItemSnapshot,
    /// C7: RFC 3339; restores an entry's original date (Recent undo).
    #[serde(default)]
    viewed_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefOnly {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RefEpisode {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(default)]
    episode_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemovePositionArgs {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(default)]
    episode_id: Option<String>,
    /// C13: drop every unfinished row of the item (all episodes of a series).
    #[serde(default)]
    all_episodes: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Refs {
    refs: Vec<ItemRef>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ReorderArgs {
    #[serde(default)]
    source_id: Option<String>,
    refs: Vec<ItemRef>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct RecentListArgs {
    source_id: Option<String>,
    limit: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetPositionArgs {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(flatten)]
    row: PositionRow,
}

/// One position row of an item, as `positions.set` and `positions.restore`
/// take it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PositionRow {
    #[serde(default)]
    episode_id: Option<String>,
    position_seconds: f64,
    #[serde(default)]
    duration_seconds: Option<f64>,
    #[serde(default)]
    snapshot: Option<ItemSnapshot>,
    /// C14: RFC 3339; undo/restore puts a row back with its original time.
    #[serde(default)]
    updated_at: Option<String>,
    /// Undo of Mark watched/unwatched puts a watched row back as watched.
    #[serde(default)]
    watched: bool,
}

impl PositionRow {
    /// `updated_at`: the row's own time, read as its command needs it.
    fn into_input(
        self,
        item_ref: ItemRef,
        updated_at: Option<String>,
    ) -> Result<PositionInput, RpcError> {
        Ok(PositionInput {
            item_ref,
            episode_id: self.episode_id,
            position_seconds: secs(self.position_seconds)?,
            duration_seconds: self.duration_seconds.map(secs).transpose()?,
            snapshot_json: self
                .snapshot
                .as_ref()
                .map(serde_json::to_string)
                .transpose()?,
            updated_at,
            watched: self.watched,
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RestoreArgs {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(default)]
    episode_ids: Vec<String>,
    /// Also the item's own row (a movie, a series' mark).
    #[serde(default)]
    item: bool,
    rows: Vec<PositionRow>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetWatchedArgs {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    #[serde(default)]
    episode_id: Option<String>,
    watched: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SetWatchedManyArgs {
    #[serde(rename = "ref")]
    item_ref: ItemRef,
    episode_ids: Vec<String>,
    /// Also the series' own row, after its episodes.
    #[serde(default)]
    series: bool,
    watched: bool,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct LimitArgs {
    limit: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ToggleResult {
    is_favorite: bool,
}

/// Players report fractional seconds; store whole seconds.
fn secs(v: f64) -> Result<i64, RpcError> {
    if !v.is_finite() {
        return Err(RpcError::invalid("seconds must be a finite number"));
    }
    Ok(v.floor() as i64)
}

/// Registers every `favorites.*`, `recent.*`, `positions.*` and `userstate.*`
/// command.
pub fn register(r: &mut RpcRouter) {
    // favorites
    r.add("favorites.list", |state, a: SourceFilter| async move {
        let hide = crate::parental::hide_filter(&state).await?;
        let quality = crate::catalog::rpc::quality_filter(&state);
        let v = state
            .db_call(move |c| {
                super::favorites_list_filtered(c, a.source_id.as_deref(), hide, quality)
            })
            .await?;
        Ok::<Vec<FavoriteEntry>, RpcError>(v)
    });
    r.add("favorites.toggle", |state, a: RefSnapshot| async move {
        let is_favorite = state
            .db_write(move |c| super::favorite_toggle(c, &a.item_ref, &a.snapshot))
            .await?;
        Ok::<_, RpcError>(ToggleResult { is_favorite })
    });
    r.add("favorites.contains", |state, a: Refs| async move {
        let v = state
            .db_call(move |c| super::favorites_contains(c, &a.refs))
            .await?;
        Ok::<Vec<ItemRef>, RpcError>(v)
    });
    r.add("favorites.reorder", |state, a: ReorderArgs| async move {
        let hide = crate::parental::hide_filter(&state).await?;
        let quality = crate::catalog::rpc::quality_filter(&state);
        state
            .db_write(move |c| {
                super::favorites_reorder(c, a.source_id.as_deref(), &a.refs, hide, quality)
            })
            .await?;
        Ok::<(), RpcError>(())
    });
    r.add("favorites.remove", |state, a: RefOnly| async move {
        state
            .db_write(move |c| super::favorite_remove(c, &a.item_ref).map(|_| ()))
            .await?;
        Ok::<(), RpcError>(())
    });

    // recent
    r.add("recent.list", |state, a: RecentListArgs| async move {
        let hide = crate::parental::hide_filter(&state).await?;
        let quality = crate::catalog::rpc::quality_filter(&state);
        let v = state
            .db_call(move |c| {
                super::recent_list_filtered(c, a.source_id.as_deref(), a.limit, hide, quality)
            })
            .await?;
        Ok::<Vec<RecentEntry>, RpcError>(v)
    });
    r.add("recent.add", |state, a: RefSnapshot| async move {
        state
            .db_write(move |c| {
                super::recent_add_at(c, &a.item_ref, &a.snapshot, a.viewed_at.as_deref())
            })
            .await?;
        Ok::<(), RpcError>(())
    });
    r.add("recent.remove", |state, a: RefOnly| async move {
        state
            .db_write(move |c| super::recent_remove(c, &a.item_ref))
            .await?;
        Ok::<(), RpcError>(())
    });
    r.add("recent.clear", |state, a: SourceFilter| async move {
        state
            .db_write(move |c| super::recent_clear(c, a.source_id.as_deref()).map(|_| ()))
            .await?;
        Ok::<(), RpcError>(())
    });

    // positions
    r.add("positions.get", |state, a: RefEpisode| async move {
        let v = state
            .db_call(move |c| super::position_get(c, &a.item_ref, a.episode_id.as_deref()))
            .await?;
        Ok::<Option<PlaybackPosition>, RpcError>(v)
    });
    r.add("positions.set", |state, a: SetPositionArgs| async move {
        let updated_at = a
            .row
            .updated_at
            .as_deref()
            .map(|t| super::parse_viewed_at(t, "updatedAt"))
            .transpose()?;
        let input = a.row.into_input(a.item_ref, updated_at)?;
        let live = input.updated_at.is_none();
        let item_ref = input.item_ref.clone();
        let episode_id = input.episode_id.clone().unwrap_or_default();
        // A live save that finished an episode may finish its series. Dated
        // writes (undo, restore) put rows back exactly and are left alone.
        let finished_episode = state
            .db_write(move |c| {
                super::position_set(c, &input)?;
                if !live
                    || input
                        .episode_id
                        .as_deref()
                        .is_none_or(|e| e.trim().is_empty())
                {
                    return Ok(false);
                }
                Ok(
                    super::position_get(c, &input.item_ref, input.episode_id.as_deref())?
                        .is_some_and(|p| {
                            p.watched && super::is_complete(p.position_seconds, p.duration_seconds)
                        }),
                )
            })
            .await?;
        if finished_episode {
            super::watched::sync_series_mark(
                &state,
                &item_ref,
                &episode_id,
                super::watched::EpisodeMark::Watched,
            )
            .await?;
        }
        Ok::<(), RpcError>(())
    });
    r.add("positions.forSeries", |state, a: RefOnly| async move {
        let v = state
            .db_call(move |c| super::positions_for_series(c, &a.item_ref))
            .await?;
        Ok::<Vec<PlaybackPosition>, RpcError>(v)
    });
    r.add(
        "positions.continueWatching",
        |state, a: LimitArgs| async move {
            let hide = crate::parental::hide_filter(&state).await?;
            let v = state
                .db_call(move |c| super::continue_watching_filtered(c, a.limit, hide))
                .await?;
            Ok::<Vec<PlaybackPosition>, RpcError>(v)
        },
    );
    r.add(
        "positions.remove",
        |state, a: RemovePositionArgs| async move {
            state
                .db_write(move |c| {
                    if a.all_episodes {
                        super::position_remove_unfinished(c, &a.item_ref).map(|_| ())
                    } else {
                        super::position_remove(c, &a.item_ref, a.episode_id.as_deref())
                    }
                })
                .await?;
            Ok::<(), RpcError>(())
        },
    );
    r.add(
        "userstate.setWatched",
        |state, a: SetWatchedArgs| async move {
            let item_ref = a.item_ref.clone();
            let episode_id = a.episode_id.clone();
            let watched = a.watched;
            state
                .db_write(move |c| {
                    super::set_watched(c, &a.item_ref, a.episode_id.as_deref(), a.watched)
                })
                .await?;
            // An episode mark keeps its series' own mark in step.
            if let Some(ep) = episode_id {
                let mark = if watched {
                    super::watched::EpisodeMark::Watched
                } else {
                    super::watched::EpisodeMark::Unmarked
                };
                super::watched::sync_series_mark(&state, &item_ref, &ep, mark).await?;
            }
            Ok::<(), RpcError>(())
        },
    );
    // Commands of their own rather than fields on the single ones: a core that
    // does not know them refuses, where it would ignore an unknown field and
    // mark or clear the whole series.
    r.add(
        "userstate.setWatchedMany",
        |state, a: SetWatchedManyArgs| async move {
            let item_ref = a.item_ref.clone();
            // With the series' own row written there is nothing left to work
            // out; otherwise these episodes may have been its last ones.
            let last = (a.watched && !a.series)
                .then(|| a.episode_ids.last().cloned())
                .flatten();
            state
                .db_write(move |c| {
                    super::set_watched_many(c, &a.item_ref, &a.episode_ids, a.series, a.watched)
                })
                .await?;
            if let Some(ep) = last {
                let mark = super::watched::EpisodeMark::Watched;
                super::watched::sync_series_mark(&state, &item_ref, &ep, mark).await?;
            }
            Ok::<(), RpcError>(())
        },
    );
    r.add("positions.restore", |state, a: RestoreArgs| async move {
        let rows = a
            .rows
            .into_iter()
            .map(|row| {
                // These times were stored before, so one the clock has since
                // been set back behind is taken too. An undated row would
                // count as a live save of now.
                let updated_at = row.updated_at.as_deref().and_then(super::normalize_ts_str);
                if updated_at.is_none() {
                    return Err(RpcError::invalid("rows need their updatedAt"));
                }
                row.into_input(a.item_ref.clone(), updated_at)
            })
            .collect::<Result<Vec<_>, _>>()?;
        state
            .db_write(move |c| {
                super::positions_restore(c, &a.item_ref, &a.episode_ids, a.item, &rows)
            })
            .await?;
        Ok::<(), RpcError>(())
    });
    // vod: `positions.watchedContains` (Run 2 C4) is registered by the
    // watched module, which owns its handler.
    super::watched::register(r);
    // vod: `sourcePins.*`.
    super::pins::register(r);
}
