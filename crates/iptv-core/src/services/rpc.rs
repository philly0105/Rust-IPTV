//! `services.*` commands. Each makes sure the service index matches the
//! catalog first, then reads under the current English-only setting,
//! left-out groups and parental hide mode.

use super::catalogue::{ServiceFacet, ServiceId};
use super::index;
use super::query::{
    self, QueryEnv, Scope, ServiceGroup, ServiceKind, ServiceRow, ServiceSort, ServiceSummary,
    ServiceTitle, TitlesQuery,
};
use crate::error::RpcError;
use crate::model::{Page, PlaybackPosition, SortDir, WatchlistEntry};
use crate::rpc::RpcRouter;
use crate::state::AppState;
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

/// The settings and parental state of this call, after the index is fresh.
async fn prepare(state: &Arc<AppState>) -> Result<QueryEnv, RpcError> {
    index::ensure_fresh(state).await?;
    let hide = crate::parental::hide_filter(state).await?;
    let settings = state.settings_snapshot();
    Ok(QueryEnv {
        hide,
        english_only: settings.english_only,
        excluded: settings.streaming.excluded_groups.into_iter().collect(),
    })
}

/// `services.list`.
pub async fn list(state: Arc<AppState>, _: ()) -> Result<Vec<ServiceSummary>, RpcError> {
    let env = prepare(&state).await?;
    Ok(state.db_call(move |c| query::list(c, &env)).await?)
}

/// `services.groups`.
pub async fn groups(state: Arc<AppState>, a: ServiceArgs) -> Result<Vec<ServiceGroup>, RpcError> {
    let env = prepare(&state).await?;
    Ok(state
        .db_call(move |c| query::groups(c, a.service, &env))
        .await?)
}

/// `services.rows`.
pub async fn rows(state: Arc<AppState>, a: RowsArgs) -> Result<Vec<ServiceRow>, RpcError> {
    let env = prepare(&state).await?;
    Ok(state
        .db_call(move |c| query::rows(c, a.service, a.kind, a.lang, &env))
        .await?)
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
    let env = prepare(&state).await?;
    let service = a.service;
    Ok(state
        .db_call(move |c| query::titles(c, service, &q, &env))
        .await?)
}

/// `services.continueWatching`.
pub async fn continue_watching(
    state: Arc<AppState>,
    a: ContinueArgs,
) -> Result<Vec<PlaybackPosition>, RpcError> {
    let env = prepare(&state).await?;
    Ok(state
        .db_call(move |c| query::continue_watching(c, a.service, a.limit, &env))
        .await?)
}

/// `services.myList`.
pub async fn my_list(
    state: Arc<AppState>,
    a: ServiceArgs,
) -> Result<Vec<WatchlistEntry>, RpcError> {
    let env = prepare(&state).await?;
    Ok(state
        .db_call(move |c| query::my_list(c, a.service, &env))
        .await?)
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
