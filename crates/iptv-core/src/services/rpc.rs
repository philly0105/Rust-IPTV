//! `services.*` commands. Each makes sure the service index matches the
//! catalog first, then reads under the current English-only setting,
//! left-out groups and parental hide mode.

use super::catalogue::{ServiceFacet, ServiceId};
use super::index;
use super::query::{
    self, QueryEnv, Scope, ServiceGroup, ServiceKind, ServiceRow, ServiceSort, ServiceSummary,
    ServiceTitle, TitlesQuery,
};
use crate::error::{CoreResult, RpcError};
use crate::model::{Page, PlaybackPosition, SortDir, WatchlistEntry};
use crate::rpc::RpcRouter;
use crate::state::AppState;
use rusqlite::Connection;
use serde::Deserialize;
use std::sync::Arc;

/// Every command `register` adds.
pub const COMMANDS: &[&str] = &[
    "services.list",
    "services.groups",
    "services.rows",
    "services.titles",
    "services.continueWatching",
    "services.myList",
];

/// `{ service }`.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceArgs {
    pub service: ServiceId,
}

/// `services.rows` arguments.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RowsArgs {
    pub service: ServiceId,
    #[serde(default)]
    pub kind: Option<ServiceKind>,
    #[serde(default)]
    pub lang: Option<String>,
}

/// `services.titles` arguments.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TitlesArgs {
    pub service: ServiceId,
    #[serde(default)]
    pub kind: Option<ServiceKind>,
    #[serde(default)]
    pub facet: Option<ServiceFacet>,
    #[serde(default)]
    pub lang: Option<String>,
    #[serde(default)]
    pub year_from: Option<i32>,
    #[serde(default)]
    pub year_to: Option<i32>,
    #[serde(default)]
    pub sort: Option<ServiceSort>,
    #[serde(default)]
    pub dir: Option<SortDir>,
    #[serde(default)]
    pub search: Option<String>,
    #[serde(default)]
    pub with_backdrop: bool,
    #[serde(default)]
    pub offset: i64,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// `services.continueWatching` arguments.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ContinueArgs {
    pub service: ServiceId,
    #[serde(default)]
    pub limit: Option<i64>,
}

/// The settings and parental state of this call.
async fn prepare(state: &Arc<AppState>) -> Result<QueryEnv, RpcError> {
    let hide = crate::parental::hide_filter(state).await?;
    let settings = state.settings_snapshot();
    Ok(QueryEnv {
        hide,
        english_only: settings.english_only,
        excluded: settings.streaming.excluded_groups.into_iter().collect(),
    })
}

/// Refreshes a stale index at most this many times before one answer; a
/// catalog that keeps changing gets an answer from its latest consistent
/// snapshot.
const FRESH_TRIES: usize = 3;

/// Runs `read` in one read transaction, so every statement of an answer
/// sees the same snapshot of the index and the catalog, and only once that
/// snapshot shows a fresh index. An import or a background refresh that
/// commits meanwhile is not seen halfway: the next call reads it whole.
pub async fn read_fresh<T, F>(state: &Arc<AppState>, read: F) -> Result<T, RpcError>
where
    T: Send + 'static,
    F: Fn(&Connection, &QueryEnv) -> CoreResult<T> + Send + Sync + 'static,
{
    let env = Arc::new(prepare(state).await?);
    let read = Arc::new(read);
    for attempt in 0..=FRESH_TRIES {
        let (env, read) = (env.clone(), read.clone());
        let last = attempt == FRESH_TRIES;
        let answer = state
            .db_call(move |c| {
                let tx = c.transaction()?;
                if !last && !index::is_fresh(&tx)? {
                    return Ok(None);
                }
                read(&tx, &env).map(Some)
            })
            .await?;
        match answer {
            Some(v) => return Ok(v),
            None => {
                index::refresh_now(state).await?;
            }
        }
    }
    unreachable!("the last attempt always answers")
}

/// `services.list`.
pub async fn list(state: Arc<AppState>, _: ()) -> Result<Vec<ServiceSummary>, RpcError> {
    read_fresh(&state, query::list).await
}

/// `services.groups`.
pub async fn groups(state: Arc<AppState>, a: ServiceArgs) -> Result<Vec<ServiceGroup>, RpcError> {
    read_fresh(&state, move |c, env| query::groups(c, a.service, env)).await
}

/// `services.rows`.
pub async fn rows(state: Arc<AppState>, a: RowsArgs) -> Result<Vec<ServiceRow>, RpcError> {
    read_fresh(&state, move |c, env| {
        query::rows(c, a.service, a.kind, a.lang.clone(), env)
    })
    .await
}

/// `services.titles`.
pub async fn titles(state: Arc<AppState>, a: TitlesArgs) -> Result<Page<ServiceTitle>, RpcError> {
    let q = TitlesQuery {
        scope: Scope {
            kind: a.kind,
            facet: a.facet,
            lang: a.lang,
            year_from: a.year_from,
            year_to: a.year_to,
        },
        sort: a.sort.unwrap_or_default(),
        dir: a.dir,
        search: a.search,
        with_backdrop: a.with_backdrop,
        offset: a.offset,
        limit: a.limit,
    };
    // Bad arguments answer before any index work.
    q.scope.validate()?;
    let service = a.service;
    read_fresh(&state, move |c, env| query::titles(c, service, &q, env)).await
}

/// `services.continueWatching`.
pub async fn continue_watching(
    state: Arc<AppState>,
    a: ContinueArgs,
) -> Result<Vec<PlaybackPosition>, RpcError> {
    read_fresh(&state, move |c, env| {
        query::continue_watching(c, a.service, a.limit, env)
    })
    .await
}

/// `services.myList`.
pub async fn my_list(
    state: Arc<AppState>,
    a: ServiceArgs,
) -> Result<Vec<WatchlistEntry>, RpcError> {
    read_fresh(&state, move |c, env| query::my_list(c, a.service, env)).await
}

/// Registers the `services.*` commands.
pub fn register(r: &mut RpcRouter) {
    r.add("services.list", list);
    r.add("services.groups", groups);
    r.add("services.rows", rows);
    r.add("services.titles", titles);
    r.add("services.continueWatching", continue_watching);
    r.add("services.myList", my_list);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commands_list_exactly_what_register_adds() {
        let mut r = RpcRouter::new();
        register(&mut r);
        let mut names = r.names();
        names.sort();
        let mut expected = COMMANDS.to_vec();
        expected.sort();
        assert_eq!(names, expected);
    }
}
