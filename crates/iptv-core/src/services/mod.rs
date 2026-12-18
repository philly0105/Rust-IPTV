//! `services` module: the Streaming page's tabs. Playlist groups whose
//! names copy a streaming service ("NETFLIX SERIES", "SRS - DISNEY+ [FR]")
//! are matched to one of twelve services ([`catalogue`]), indexed into
//! compact per-service rows ([`index`], migration 0032), and read as
//! paged, de-duplicated titles and tab rows ([`query`]) by the
//! `services.*` commands ([`rpc`]).

pub mod catalogue;
pub mod index;
pub mod query;
pub mod rpc;

pub use catalogue::{match_group, FacetSet, ServiceFacet, ServiceId, ServiceMatch};
pub use index::spawn_reindex;

use crate::error::CoreResult;
use crate::settings::{MAX_EXCLUDED_GROUPS, MAX_EXCLUDED_GROUP_LEN};
use crate::state::AppState;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;

/// Starts the first index refresh in the background, so startup never
/// waits on it; the first `services.*` command waits only if it is still
/// running then.
pub async fn init(state: Arc<AppState>) -> CoreResult<()> {
    spawn_reindex(&state);
    Ok(())
}

/// The source id a `streaming.excludedGroups` key names
/// (`"<sourceId>|<contentType>|<categoryId>"`).
fn key_source(key: &str) -> Option<&str> {
    key.split_once('|').map(|(source, _)| source)
}

/// Drops the left-out groups of a removed source from
/// `streaming.excludedGroups`, so they neither linger against the limit nor
/// leave a group out of a later source that happens to get the same id.
pub async fn forget_source(state: &AppState, id: &str) {
    let named = |k: &String| key_source(k) == Some(id);
    if !state
        .settings_snapshot()
        .streaming
        .excluded_groups
        .iter()
        .any(named)
    {
        return;
    }
    let pruned = crate::settings::modify(state, |s| {
        s.streaming.excluded_groups.retain(|k| !named(k));
    })
    .await;
    if let Err(e) = pruned {
        tracing::warn!(error = %e, "left-out groups of a removed source were not pruned");
    }
}

/// The left-out group keys of a backup, rewritten for the sources they were
/// restored as: `source_map` maps each source id the backup exported to the
/// id the restore gave it (the same id, a fresh one, or the existing source
/// with the same playlist). A key naming a source the restore did not
/// carry keeps its id: it still leaves that group out if such a source is
/// added later, and the source's removal prunes it. Keys longer than
/// settings accept are dropped; the order and first occurrences stay.
pub fn remap_excluded_groups(keys: &[String], source_map: &HashMap<String, String>) -> Vec<String> {
    let mut seen = HashSet::new();
    keys.iter()
        .filter_map(|k| {
            let k = k.trim();
            let (source, rest) = k.split_once('|')?;
            let key = match source_map.get(source) {
                Some(target) => format!("{target}|{rest}"),
                None => k.to_string(),
            };
            (key.chars().count() <= MAX_EXCLUDED_GROUP_LEN).then_some(key)
        })
        .filter(|k| seen.insert(k.clone()))
        .collect()
}

/// Restores a backup's `streaming.excludedGroups` once its sources are in
/// place: the keys follow their sources through `source_map`
/// ([`remap_excluded_groups`]). Replace takes the backup's list; Merge
/// adds it to this machine's, so the groups left out here stay out. A
/// backup without the setting changes nothing. Past the settings limit
/// the backup's extra keys are dropped with a warning.
pub async fn restore_excluded_groups(
    state: &AppState,
    streaming: Option<&Value>,
    source_map: &HashMap<String, String>,
    replace: bool,
    warnings: &mut Vec<String>,
) -> CoreResult<()> {
    let Some(keys) = streaming
        .and_then(|s| s.get("excludedGroups"))
        .and_then(Value::as_array)
    else {
        return Ok(());
    };
    let keys: Vec<String> = keys
        .iter()
        .filter_map(|k| k.as_str().map(str::to_string))
        .collect();
    let restored = remap_excluded_groups(&keys, source_map);
    let mut dropped = 0;
    let result = crate::settings::modify(state, |s| {
        let mut next = if replace {
            Vec::new()
        } else {
            s.streaming.excluded_groups.clone()
        };
        for key in restored {
            if next.contains(&key) {
                continue;
            }
            if next.len() >= MAX_EXCLUDED_GROUPS {
                dropped += 1;
                continue;
            }
            next.push(key);
        }
        s.streaming.excluded_groups = next;
    })
    .await;
    if dropped > 0 {
        warnings.push(format!(
            "{dropped} groups left out of Streaming tabs were not restored: at most {MAX_EXCLUDED_GROUPS} can be left out"
        ));
    }
    result.map(|_| ())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn left_out_groups_follow_their_sources() {
        let map: HashMap<String, String> = [
            ("old-a".to_string(), "new-a".to_string()),
            ("same".to_string(), "same".to_string()),
        ]
        .into();
        let keys: Vec<String> = [
            "old-a|movie|7",
            "same|series|3",
            "local|movie|9",
            "gone|movie|1",
            "no separator",
            " old-a|movie|7 ",
        ]
        .map(String::from)
        .to_vec();
        assert_eq!(
            remap_excluded_groups(&keys, &map),
            [
                "new-a|movie|7",
                "same|series|3",
                "local|movie|9",
                "gone|movie|1"
            ]
        );
        let long = format!("old-a|movie|{}", "x".repeat(MAX_EXCLUDED_GROUP_LEN));
        assert!(remap_excluded_groups(&[long], &map).is_empty());
    }

    #[test]
    fn a_key_names_its_source() {
        assert_eq!(key_source("a|movie|1"), Some("a"));
        assert_eq!(key_source("a"), None);
    }
}
