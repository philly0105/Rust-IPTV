//! Readers of the service index: tab summaries, groups, rows, paged
//! de-duplicated titles and the membership filter of continue watching
//! and My List.
//!
//! Every filter of a scope that depends on the group (hidden, left out,
//! locked, adult, language, facet) is resolved in Rust against the few
//! groups of the service and reaches SQL as one set of group ids, so the
//! scan stays on the service's clustered rows. Row-level filters (the
//! English-only verdict, the year of the title key, search words, locked
//! items) are plain column tests. De-duplication is a `GROUP BY` on the
//! title key in index order with `min(rank)` choosing the shown copy;
//! only the rows of the returned page are read from `items`.

use super::catalogue::{in_english_scope, FacetSet, ServiceFacet, ServiceId};
use super::index::{kind_code, title_name};
use crate::catalog::vodfilter::YEAR_RANGE;
use crate::catalog::NamedRow;
use crate::error::{CoreError, CoreResult};
use crate::model::{
    ContentType, ItemRef, ItemSnapshot, Page, PlaybackPosition, SeriesItem, SortDir, VodItem,
    WatchlistEntry,
};
use crate::parental::{self, Hide};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt::Write as _;

/// Default page size of `services.titles`.
pub const DEFAULT_LIMIT: i64 = 40;
/// Largest page of `services.titles`.
pub const MAX_LIMIT: i64 = 200;
/// Default length of `services.continueWatching`.
pub const CONTINUE_DEFAULT_LIMIT: i64 = 20;
/// Longest `services.continueWatching`.
pub const CONTINUE_MAX_LIMIT: i64 = 200;
/// Rated titles a scope needs for a `top` row.
pub const TOP_ROW_MIN: i64 = 10;
/// Titles a facet needs for its own row (brand facets need one).
pub const FACET_ROW_MIN: i64 = 6;
/// Titles a year needs for its own row.
pub const YEAR_ROW_MIN: i64 = 10;
/// Most year rows a tab shows.
pub const YEAR_ROWS: usize = 3;
/// Search words past this many are ignored.
const MAX_SEARCH_WORDS: usize = 16;

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

/// Movies or series.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ServiceKind {
    Movie,
    Series,
}

impl ServiceKind {
    /// The catalog content type of the kind.
    pub fn content_type(self) -> ContentType {
        match self {
            ServiceKind::Movie => ContentType::Movie,
            ServiceKind::Series => ContentType::Series,
        }
    }
}

/// Order of `services.titles`.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ServiceSort {
    #[default]
    Added,
    Rating,
    Year,
    Name,
}

/// `services.list`: one service that has titles.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceSummary {
    /// The service.
    pub id: ServiceId,
    /// Distinct movies under the default language scope, after de-duplication.
    pub movies: i64,
    /// Distinct series under the default language scope, after de-duplication.
    pub series: i64,
    /// Channels in live groups that name the service.
    pub live_channels: i64,
    /// Playlist groups feeding the tab (hidden and left-out groups not counted).
    pub groups: i64,
}

/// `services.groups`: one playlist group matched to a service.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceGroup {
    pub source_id: String,
    pub content_type: ContentType,
    pub category_id: String,
    /// The group's name as the playlist spells it.
    pub name: String,
    /// Items the catalog holds in the group.
    pub item_count: i64,
    /// What the name says besides the service.
    pub facets: Vec<ServiceFacet>,
    /// A BCP 47 tag or a language group id; absent when the name says nothing.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lang: Option<String>,
    /// Left out of the tab by the user (`streaming.excludedGroups`).
    pub excluded: bool,
    /// Hidden in Movies, Series or Live TV; hidden groups never feed a tab.
    pub hidden: bool,
}

/// The item of a [`ServiceTitle`]: a movie or a series, exactly as
/// `catalog.movies` / `catalog.series` return it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum TitleItem {
    Vod(VodItem),
    Series(SeriesItem),
}

/// `services.titles`: one de-duplicated title.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceTitle {
    /// The copy shown.
    pub item: TitleItem,
    /// Facets of the group the shown copy is in.
    pub facets: Vec<ServiceFacet>,
    /// Copies of this title in scope (same title key, across sources and groups).
    pub copies: i64,
}

/// `services.rows`: one row a tab can show.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ServiceRow {
    /// `new`, `top`, `new-series`, `new-movies`, `facet-<facet>`, `year-<yyyy>`.
    pub id: String,
    /// The kind the row's titles are limited to, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<ServiceKind>,
    /// The facet of a `facet-*` row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub facet: Option<ServiceFacet>,
    /// The year of a `year-*` row.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub year: Option<i32>,
    /// The order of the row's titles.
    pub sort: ServiceSort,
    /// Distinct titles in the row under the scope asked for.
    pub count: i64,
}

/// Which titles of a service a query covers.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Scope {
    /// Movies or series only; both when `None`.
    pub kind: Option<ServiceKind>,
    /// Titles of groups with this facet only (`uhd` takes Dolby Vision too).
    pub facet: Option<ServiceFacet>,
    /// `None`: follow the English-only setting; `"all"`; `"en"`; or a
    /// group language to match exactly.
    pub lang: Option<String>,
    /// Earliest title year; titles without a year drop out when set.
    pub year_from: Option<i32>,
    /// Latest title year; titles without a year drop out when set.
    pub year_to: Option<i32>,
}

impl Scope {
    /// Rejects a year range outside 1900..=2100 or reversed.
    pub fn validate(&self) -> CoreResult<()> {
        for (name, y) in [("yearFrom", self.year_from), ("yearTo", self.year_to)] {
            if let Some(y) = y {
                if !YEAR_RANGE.contains(&y) {
                    return Err(CoreError::invalid(format!(
                        "{name} must be between {} and {}, got {y}",
                        YEAR_RANGE.start(),
                        YEAR_RANGE.end()
                    )));
                }
            }
        }
        if let (Some(from), Some(to)) = (self.year_from, self.year_to) {
            if from > to {
                return Err(CoreError::invalid(format!(
                    "yearFrom ({from}) must not be after yearTo ({to})"
                )));
            }
        }
        Ok(())
    }
}

/// What `services.titles` pages through.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TitlesQuery {
    /// Which titles.
    pub scope: Scope,
    /// Their order; ties break on the title key, so pages never overlap.
    pub sort: ServiceSort,
    /// `None`: descending for date, rating and year, ascending for name.
    pub dir: Option<SortDir>,
    /// Words that must all appear in the folded title.
    pub search: Option<String>,
    /// Only titles whose shown copy has a provider backdrop.
    pub with_backdrop: bool,
    /// Titles to skip; negative counts as 0.
    pub offset: i64,
    /// Page size; [`DEFAULT_LIMIT`] when `None`, clamped to 1..=[`MAX_LIMIT`].
    pub limit: Option<i64>,
}

/// The settings and parental state every reader applies.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct QueryEnv {
    /// Parental hide mode, when on.
    pub hide: Option<Hide>,
    /// The English-only setting: the default language scope.
    pub english_only: bool,
    /// `streaming.excludedGroups` keys.
    pub excluded: HashSet<String>,
}

// ---------------------------------------------------------------------------
// Groups
// ---------------------------------------------------------------------------

/// One indexed group with what decides whether it feeds its tab.
#[derive(Debug, Clone)]
struct Group {
    gid: i64,
    service: ServiceId,
    source_id: String,
    content_type: ContentType,
    category_id: String,
    name: String,
    facets: FacetSet,
    lang: Option<String>,
    hidden: bool,
    excluded: bool,
    /// Locked, or adult-named with auto-adult, while hide mode is on.
    locked: bool,
    item_count: i64,
}

impl Group {
    fn feeds_tab(&self) -> bool {
        !self.hidden && !self.excluded && !self.locked
    }
    fn is_title_group(&self) -> bool {
        kind_code(self.content_type).is_some()
    }
}

/// The `streaming.excludedGroups` key of a group.
pub fn group_key(source_id: &str, content_type: ContentType, category_id: &str) -> String {
    format!("{source_id}|{}|{category_id}", content_type.as_str())
}

/// Category locks, as `(source, type, category)`.
fn category_locks(conn: &Connection) -> CoreResult<HashSet<(String, String, String)>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source_id, content_type, target_id FROM parental_locks WHERE kind = 'category'",
    )?;
    let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
    Ok(rows.collect::<Result<_, _>>()?)
}

/// Item locks per `(source, type)`.
fn item_locks(conn: &Connection) -> CoreResult<BTreeMap<(String, ContentType), Vec<String>>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source_id, content_type, target_id FROM parental_locks WHERE kind = 'item' ORDER BY source_id, content_type, target_id",
    )?;
    let mut rows = stmt.query([])?;
    let mut out: BTreeMap<(String, ContentType), Vec<String>> = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let ct: String = r.get(1)?;
        if let Ok(ct) = ct.parse::<ContentType>() {
            out.entry((r.get(0)?, ct)).or_default().push(r.get(2)?);
        }
    }
    Ok(out)
}

/// Indexed groups of one service, or of all, in `services.groups` order:
/// series, movies, live; then source order; then category position.
fn load_groups(
    conn: &Connection,
    service: Option<ServiceId>,
    env: &QueryEnv,
) -> CoreResult<Vec<Group>> {
    let locks = match env.hide {
        Some(_) => category_locks(conn)?,
        None => HashSet::new(),
    };
    let mut stmt = conn.prepare_cached(
        "SELECT g.gid, g.service, g.source_id, g.content_type, g.category_id, g.facets, g.lang,
                c.name, COALESCE(c.hidden, 0), COALESCE(c.item_count, 0)
         FROM service_groups g
         LEFT JOIN categories c ON c.source_id = g.source_id AND c.content_type = g.content_type AND c.category_id = g.category_id
         LEFT JOIN sources s ON s.id = g.source_id
         WHERE ?1 IS NULL OR g.service = ?1
         ORDER BY CASE g.content_type WHEN 'series' THEN 0 WHEN 'movie' THEN 1 ELSE 2 END,
                  s.position, g.source_id, c.position, g.category_id",
    )?;
    let mut rows = stmt.query(params![service.map(ServiceId::as_str)])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let Some(svc) = ServiceId::parse(&r.get::<_, String>(1)?) else {
            continue;
        };
        let Ok(ct) = r.get::<_, String>(3)?.parse::<ContentType>() else {
            continue;
        };
        let source_id: String = r.get(2)?;
        let category_id: String = r.get(4)?;
        // A category that vanished behind the index reads as hidden until
        // the next refresh drops the group.
        let name: Option<String> = r.get(7)?;
        let hidden = name.is_none() || r.get::<_, i64>(8)? != 0;
        let name = name.unwrap_or_default();
        let locked = env.hide.is_some_and(|h| {
            locks.contains(&(
                source_id.clone(),
                ct.as_str().to_string(),
                category_id.clone(),
            )) || (h.auto_adult && parental::is_adult_category(&name))
        });
        let excluded = env
            .excluded
            .contains(&group_key(&source_id, ct, &category_id));
        out.push(Group {
            gid: r.get(0)?,
            service: svc,
            facets: FacetSet(u32::try_from(r.get::<_, i64>(5)?).unwrap_or(0)),
            lang: r.get(6)?,
            source_id,
            content_type: ct,
            category_id,
            name,
            hidden,
            excluded,
            locked,
            item_count: r.get(9)?,
        });
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// The WHERE clause of a scope
// ---------------------------------------------------------------------------

/// Conditions on `service_titles` rows and the values they bind. Column
/// names carry a `§` where a table alias goes, so the same scope can test
/// both the row a query reads and the rows a subquery compares it with.
struct TitleWhere {
    sql: String,
    args: Vec<SqlValue>,
}

impl TitleWhere {
    /// The conditions on table alias `alias` (`"t."`, `"b."`, or `""`).
    fn on(&self, alias: &str) -> String {
        self.sql.replace('§', alias)
    }
}

/// The language filter a scope resolves to.
enum LangScope {
    Any,
    /// Groups in English, untagged or multi-subtitle ([`in_english_scope`]),
    /// and in them the rows the English-only rule keeps.
    English,
    /// Groups whose language is exactly this.
    Group(String),
}

fn lang_scope(scope: &Scope, env: &QueryEnv) -> LangScope {
    match scope
        .lang
        .as_deref()
        .map(str::trim)
        .filter(|l| !l.is_empty())
    {
        None if env.english_only => LangScope::English,
        None | Some("all") => LangScope::Any,
        Some("en") => LangScope::English,
        Some(other) => LangScope::Group(other.to_string()),
    }
}

/// True when a group's facets put it in a facet scope. Dolby Vision copies
/// count as 4K: both mean the heavy stream.
fn has_facet(facets: FacetSet, facet: ServiceFacet) -> bool {
    facets.contains(facet)
        || (facet == ServiceFacet::Uhd && facets.contains(ServiceFacet::DolbyVision))
}

fn int_list(ids: impl IntoIterator<Item = i64>) -> String {
    let mut s = String::new();
    for (i, id) in ids.into_iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        let _ = write!(s, "{id}");
    }
    s
}

/// Search words: folded, at least one, at most [`MAX_SEARCH_WORDS`];
/// `None` when the text is shorter than two characters after trimming.
fn search_words(search: Option<&str>) -> Option<Vec<String>> {
    let text = search?.trim();
    if text.chars().count() < 2 {
        return None;
    }
    let words: Vec<String> = text
        .split_whitespace()
        .map(crate::epg::search::fold)
        .filter(|w| !w.is_empty())
        .take(MAX_SEARCH_WORDS)
        .collect();
    (!words.is_empty()).then_some(words)
}

/// The `service_titles` conditions of a scope over the groups of one
/// service (or of several, for `services.list`), or `None` when no group
/// is in scope and the answer is empty.
fn title_where(
    services: &[ServiceId],
    kinds: &[ServiceKind],
    groups: &[Group],
    scope: &Scope,
    env: &QueryEnv,
    search: Option<&[String]>,
    item_locks: &BTreeMap<(String, ContentType), Vec<String>>,
) -> Option<TitleWhere> {
    let lang = lang_scope(scope, env);
    let kind_types: Vec<ContentType> = kinds.iter().map(|k| k.content_type()).collect();
    let candidates: Vec<&Group> = groups
        .iter()
        .filter(|g| services.contains(&g.service) && kind_types.contains(&g.content_type))
        .collect();
    let allowed: Vec<&Group> = candidates
        .iter()
        .copied()
        .filter(|g| g.feeds_tab())
        .filter(|g| match &lang {
            LangScope::Group(l) => g.lang.as_deref() == Some(l.as_str()),
            LangScope::English => in_english_scope(g.lang.as_deref()),
            LangScope::Any => true,
        })
        .filter(|g| scope.facet.is_none_or(|f| has_facet(g.facets, f)))
        .collect();
    if allowed.is_empty() {
        return None;
    }
    let mut sql = String::new();
    let mut args = Vec::new();
    let codes: Vec<i64> = services.iter().map(|s| i64::from(s.index())).collect();
    if codes.len() == 1 {
        let _ = write!(sql, "§service = {}", codes[0]);
    } else {
        let _ = write!(sql, "§service IN ({})", int_list(codes));
    }
    let kind_codes: Vec<i64> = kind_types.iter().filter_map(|ct| kind_code(*ct)).collect();
    if kind_codes.len() == 1 {
        let _ = write!(sql, " AND §kind = {}", kind_codes[0]);
    } else {
        let _ = write!(sql, " AND §kind IN ({})", int_list(kind_codes));
    }
    // Every row of these services and kinds belongs to a candidate group,
    // so the shorter of "allowed" and "left out" says the same.
    let blocked: Vec<i64> = candidates
        .iter()
        .filter(|g| !allowed.iter().any(|a| a.gid == g.gid))
        .map(|g| g.gid)
        .collect();
    if !blocked.is_empty() {
        if blocked.len() <= allowed.len() {
            let _ = write!(sql, " AND §gid NOT IN ({})", int_list(blocked));
        } else {
            let _ = write!(
                sql,
                " AND §gid IN ({})",
                int_list(allowed.iter().map(|g| g.gid))
            );
        }
    }
    if matches!(lang, LangScope::English) {
        sql.push_str(" AND §non_english = 0");
    }
    if scope.year_from.is_some() || scope.year_to.is_some() {
        let from = scope.year_from.unwrap_or(1);
        let to = scope.year_to.unwrap_or(9999);
        let _ = write!(sql, " AND §ryear BETWEEN {} AND {}", from.max(1), to);
    }
    for w in search.unwrap_or_default() {
        sql.push_str(" AND instr(§fkey, ?) > 0");
        args.push(SqlValue::Text(w.clone()));
    }
    if env.hide.is_some() {
        for ((source, ct), ids) in item_locks {
            let gids: Vec<i64> = allowed
                .iter()
                .filter(|g| &g.source_id == source && g.content_type == *ct)
                .map(|g| g.gid)
                .collect();
            if gids.is_empty() {
                continue;
            }
            let _ = write!(
                sql,
                " AND NOT (§gid IN ({}) AND §item_id IN ({}))",
                int_list(gids),
                vec!["?"; ids.len()].join(",")
            );
            args.extend(ids.iter().map(|id| SqlValue::Text(id.clone())));
        }
    }
    Some(TitleWhere { sql, args })
}

fn scope_kinds(kind: Option<ServiceKind>) -> Vec<ServiceKind> {
    match kind {
        Some(k) => vec![k],
        None => vec![ServiceKind::Movie, ServiceKind::Series],
    }
}

/// The de-duplicating subquery: one row per title key with the shown
/// copy's columns (SQLite takes bare columns from the `min()` row).
fn grouped(w: &TitleWhere) -> String {
    format!(
        "SELECT kind, fkey, ryear, min(rank) AS r, gid, item_id, added, rating, backdrop, count(*) AS copies
         FROM service_titles WHERE {} GROUP BY kind, fkey, ryear",
        w.on("")
    )
}

// ---------------------------------------------------------------------------
// services.titles
// ---------------------------------------------------------------------------

/// A page of de-duplicated titles of `service`.
pub fn titles(
    conn: &Connection,
    service: ServiceId,
    q: &TitlesQuery,
    env: &QueryEnv,
) -> CoreResult<Page<ServiceTitle>> {
    q.scope.validate()?;
    let offset = q.offset.max(0);
    let limit = q.limit.unwrap_or(DEFAULT_LIMIT).clamp(1, MAX_LIMIT);
    let groups = load_groups(conn, Some(service), env)?;
    let locks = match env.hide {
        Some(_) => item_locks(conn)?,
        None => BTreeMap::new(),
    };
    let words = search_words(q.search.as_deref());
    let Some(w) = title_where(
        &[service],
        &scope_kinds(q.scope.kind),
        &groups,
        &q.scope,
        env,
        words.as_deref(),
        &locks,
    ) else {
        return Ok(Page::empty(offset, limit));
    };
    let picked = page_rows(conn, &w, q, offset, limit)?;
    let total = if picked.is_empty() || offset > 0 || picked.len() as i64 == limit {
        count_titles_in(conn, &w, q)?
    } else {
        // A short first page holds the whole scope.
        picked.len() as i64
    };
    let by_gid: HashMap<i64, &Group> = groups.iter().map(|g| (g.gid, g)).collect();
    let mut items = Vec::with_capacity(picked.len());
    for p in picked {
        let Some(g) = by_gid.get(&p.gid) else {
            continue;
        };
        let r = ItemRef::new(g.source_id.clone(), g.content_type, p.item_id);
        // A row the index still lists but the catalog lost between the
        // freshness check and this read is skipped, not an error.
        let Some(named) = crate::catalog::get_named(conn, &r)? else {
            continue;
        };
        items.push(ServiceTitle {
            item: to_item(named, p.ryear),
            facets: g.facets.to_vec(),
            copies: p.copies,
        });
    }
    Ok(Page {
        items,
        total,
        offset,
        limit,
    })
}

/// Conditions on the shown copy (alias `alias`) that the scope's rows do
/// not carry: a rating for the rating sort, a backdrop when asked.
fn shown_copy_filters(q: &TitlesQuery, alias: &str) -> String {
    let mut sql = String::new();
    if q.sort == ServiceSort::Rating {
        let _ = write!(sql, " AND {alias}rating IS NOT NULL");
    }
    if q.with_backdrop {
        let _ = write!(sql, " AND {alias}backdrop = 1");
    }
    sql
}

/// Distinct titles of a scope, with the shown-copy filters applied.
fn count_titles_in(conn: &Connection, w: &TitleWhere, q: &TitlesQuery) -> CoreResult<i64> {
    let shown = shown_copy_filters(q, "");
    let sql = if shown.is_empty() {
        // Without them only the keys matter: no shown copy to pick, the
        // cheapest grouping.
        format!(
            "SELECT count(*) FROM (SELECT 1 FROM service_titles WHERE {} GROUP BY kind, fkey, ryear)",
            w.on("")
        )
    } else {
        format!("SELECT count(*) FROM ({}) WHERE 1{shown}", grouped(w))
    };
    Ok(conn
        .prepare_cached(&sql)?
        .query_row(params_from_iter(w.args.iter()), |r| r.get(0))?)
}

/// The index a descending sort walks in order, with its ORDER BY. Each
/// leads with the service and ends with the title key, so the walk needs
/// no sort and stops once the page is full.
fn walk_order(sort: ServiceSort) -> Option<(&'static str, &'static str)> {
    match sort {
        ServiceSort::Added => Some((
            "idx_service_titles_added",
            "t.added DESC, t.fkey, t.ryear, t.kind",
        )),
        ServiceSort::Rating => Some((
            "idx_service_titles_rating",
            "t.rating DESC, t.fkey, t.ryear, t.kind",
        )),
        // Titles without a year have ryear 0, last in a descending walk.
        ServiceSort::Year => Some(("idx_service_titles_year", "t.ryear DESC, t.fkey, t.kind")),
        ServiceSort::Name => None,
    }
}

/// The shown copy of one title on a page.
struct Picked {
    gid: i64,
    item_id: String,
    /// The title key's year after resolution; 0 when it has none.
    ryear: i64,
    copies: i64,
}

/// The shown copies of one page.
///
/// Default (descending) date, rating and year sorts walk that column's
/// index and keep a row only when no better copy of its title is in scope,
/// so a page reads about `offset + limit` titles' rows instead of grouping
/// and sorting the whole service. Name order and ascending sorts group
/// the scope (in key order) and sort it.
fn page_rows(
    conn: &Connection,
    w: &TitleWhere,
    q: &TitlesQuery,
    offset: i64,
    limit: i64,
) -> CoreResult<Vec<Picked>> {
    let default_dir = if q.sort == ServiceSort::Name {
        SortDir::Asc
    } else {
        SortDir::Desc
    };
    let dir = q.dir.unwrap_or(default_dir);
    let mut args: Vec<&SqlValue> = Vec::new();
    let sql = match walk_order(q.sort).filter(|_| dir == SortDir::Desc) {
        Some((index, order)) => {
            args.extend(w.args.iter());
            args.extend(w.args.iter());
            format!(
                "SELECT t.gid, t.item_id, t.kind, t.fkey, t.ryear FROM service_titles t INDEXED BY {index}
                 WHERE {}{}
                   AND NOT EXISTS (SELECT 1 FROM service_titles b
                     WHERE b.service = t.service AND b.kind = t.kind AND b.fkey = t.fkey AND b.ryear = t.ryear
                       AND (b.rank, b.gid, b.item_id) < (t.rank, t.gid, t.item_id) AND {})
                 ORDER BY {order} LIMIT {limit} OFFSET {offset}",
                w.on("t."),
                shown_copy_filters(q, "t."),
                w.on("b."),
            )
        }
        None => {
            args.extend(w.args.iter());
            let dir = match dir {
                SortDir::Asc => "ASC",
                SortDir::Desc => "DESC",
            };
            let order = match q.sort {
                ServiceSort::Added => format!("added {dir} NULLS LAST, "),
                ServiceSort::Rating => format!("rating {dir}, "),
                ServiceSort::Year => format!("(ryear = 0), ryear {dir}, "),
                ServiceSort::Name => format!("fkey {dir}, "),
            };
            format!(
                "SELECT gid, item_id, kind, fkey, ryear FROM ({}) WHERE 1{}
                 ORDER BY {order}fkey, ryear, kind LIMIT {limit} OFFSET {offset}",
                grouped(w),
                shown_copy_filters(q, ""),
            )
        }
    };
    let rows: Vec<(i64, String, i64, String, i64)> = {
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(params_from_iter(args), |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    // Copies of each title on the page: a short range of the clustered key.
    let mut count = conn.prepare_cached(&format!(
        "SELECT count(*) FROM service_titles WHERE {} AND kind = ? AND fkey = ? AND ryear = ?",
        w.on("")
    ))?;
    let mut out = Vec::with_capacity(rows.len());
    for (gid, item_id, kind, fkey, ryear) in rows {
        let mut a: Vec<SqlValue> = w.args.clone();
        a.extend([
            SqlValue::Integer(kind),
            SqlValue::Text(fkey),
            SqlValue::Integer(ryear),
        ]);
        let copies: i64 = count.query_row(params_from_iter(a.iter()), |r| r.get(0))?;
        out.push(Picked {
            gid,
            item_id,
            ryear,
            copies,
        });
    }
    Ok(out)
}

/// The item as `catalog.movies` / `catalog.series` return it, except
/// `titleBase` and `year`: the name the tab shows ([`title_name`] of the raw
/// title, so cards and TMDB lookups get the clean name) and the title key's
/// resolved year (`ryear`, 0 for none).
fn to_item(named: NamedRow, ryear: i64) -> TitleItem {
    let name = title_name(&named.row.title);
    let display = Some(name.display).filter(|d| !d.trim().is_empty());
    let year = (ryear != 0).then_some(ryear);
    if named.row.content_type == ContentType::Series {
        let mut s = named.into_series();
        s.title_base = display;
        s.year = year;
        TitleItem::Series(s)
    } else {
        let mut v = named.into_vod();
        v.title_base = display;
        v.year = year;
        TitleItem::Vod(v)
    }
}

// ---------------------------------------------------------------------------
// services.rows
// ---------------------------------------------------------------------------

/// The facets that get a row, each with the groups that feed it.
const ROW_FACETS: [ServiceFacet; 15] = [
    ServiceFacet::Kids,
    ServiceFacet::Docs,
    ServiceFacet::Reality,
    ServiceFacet::Anime,
    ServiceFacet::StandUp,
    ServiceFacet::Asia,
    ServiceFacet::Music,
    ServiceFacet::Sports,
    ServiceFacet::Podcast,
    ServiceFacet::AdultAnimation,
    ServiceFacet::Uhd,
    ServiceFacet::Marvel,
    ServiceFacet::StarWars,
    ServiceFacet::Pixar,
    ServiceFacet::NatGeo,
];

/// The rows a tab shows under a scope, in display order.
pub fn rows(
    conn: &Connection,
    service: ServiceId,
    kind: Option<ServiceKind>,
    lang: Option<String>,
    env: &QueryEnv,
) -> CoreResult<Vec<ServiceRow>> {
    let scope = Scope {
        kind,
        lang,
        ..Scope::default()
    };
    let groups = load_groups(conn, Some(service), env)?;
    let locks = match env.hide {
        Some(_) => item_locks(conn)?,
        None => BTreeMap::new(),
    };
    let Some(w) = title_where(
        &[service],
        &scope_kinds(kind),
        &groups,
        &scope,
        env,
        None,
        &locks,
    ) else {
        return Ok(Vec::new());
    };
    // Facets present among the groups in scope, each as a 0/1 column of
    // the grouped titles: a title is in a facet row when any of its copies
    // in scope is in a group with that facet.
    let in_scope: Vec<&Group> = groups
        .iter()
        .filter(|g| g.feeds_tab() && g.is_title_group())
        .collect();
    let facets: Vec<(ServiceFacet, Vec<i64>)> = ROW_FACETS
        .iter()
        .filter_map(|f| {
            let gids: Vec<i64> = in_scope
                .iter()
                .filter(|g| has_facet(g.facets, *f))
                .map(|g| g.gid)
                .collect();
            (!gids.is_empty()).then_some((*f, gids))
        })
        .collect();
    let mut cols = String::new();
    let mut sums = String::new();
    for (i, (_, gids)) in facets.iter().enumerate() {
        let _ = write!(
            cols,
            ", sum(gid IN ({})) AS f{i}",
            int_list(gids.iter().copied())
        );
        let _ = write!(sums, ", sum(f{i} > 0)");
    }
    let sql = format!(
        "SELECT count(*), sum(kind = 0), sum(kind = 1), sum(rating IS NOT NULL){sums}
         FROM (SELECT kind, min(rank), rating{cols} FROM service_titles WHERE {} GROUP BY kind, fkey, ryear)",
        w.on("")
    );
    let counts: Vec<i64> =
        conn.prepare_cached(&sql)?
            .query_row(params_from_iter(w.args.iter()), |r| {
                (0..4 + facets.len())
                    .map(|i| r.get::<_, Option<i64>>(i).map(Option::unwrap_or_default))
                    .collect()
            })?;
    let (total, movies, series, rated) = (counts[0], counts[1], counts[2], counts[3]);
    let mut out = Vec::new();
    if total == 0 {
        return Ok(out);
    }
    let row = |id: String, kind, facet, year, sort, count| ServiceRow {
        id,
        kind,
        facet,
        year,
        sort,
        count,
    };
    out.push(row(
        "new".into(),
        kind,
        None,
        None,
        ServiceSort::Added,
        total,
    ));
    if rated >= TOP_ROW_MIN {
        out.push(row(
            "top".into(),
            kind,
            None,
            None,
            ServiceSort::Rating,
            rated,
        ));
    }
    if kind.is_none() && movies > 0 && series > 0 {
        out.push(row(
            "new-series".into(),
            Some(ServiceKind::Series),
            None,
            None,
            ServiceSort::Added,
            series,
        ));
        out.push(row(
            "new-movies".into(),
            Some(ServiceKind::Movie),
            None,
            None,
            ServiceSort::Added,
            movies,
        ));
    }
    let mut facet_rows: Vec<(ServiceFacet, i64)> = facets
        .iter()
        .enumerate()
        .map(|(i, (f, _))| (*f, counts[4 + i]))
        .filter(|(f, n)| *n >= if f.is_brand() { 1 } else { FACET_ROW_MIN })
        .collect();
    // Count descending; equal counts keep the facet order (stable sort).
    facet_rows.sort_by_key(|r| std::cmp::Reverse(r.1));
    for (f, n) in facet_rows {
        out.push(row(
            format!("facet-{}", f.as_str()),
            kind,
            Some(f),
            None,
            ServiceSort::Added,
            n,
        ));
    }
    let years_sql = format!(
        "SELECT ryear, count(*) FROM (SELECT ryear FROM service_titles WHERE {} AND ryear <> 0 GROUP BY kind, fkey, ryear)
         GROUP BY ryear HAVING count(*) >= {YEAR_ROW_MIN} ORDER BY ryear DESC LIMIT {YEAR_ROWS}",
        w.on("")
    );
    let mut stmt = conn.prepare_cached(&years_sql)?;
    let years = stmt.query_map(params_from_iter(w.args.iter()), |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))
    })?;
    for y in years {
        let (year, n) = y?;
        let year = i32::try_from(year).unwrap_or_default();
        out.push(row(
            format!("year-{year}"),
            kind,
            None,
            Some(year),
            ServiceSort::Added,
            n,
        ));
    }
    Ok(out)
}

// ---------------------------------------------------------------------------
// services.list and services.groups
// ---------------------------------------------------------------------------

/// Every service with titles under the default scope, most titles first,
/// equal counts in service order.
pub fn list(conn: &Connection, env: &QueryEnv) -> CoreResult<Vec<ServiceSummary>> {
    let groups = load_groups(conn, None, env)?;
    let locks = match env.hide {
        Some(_) => item_locks(conn)?,
        None => BTreeMap::new(),
    };
    let mut counts: HashMap<(i64, i64), i64> = HashMap::new();
    if let Some(w) = title_where(
        &ServiceId::ALL,
        &[ServiceKind::Movie, ServiceKind::Series],
        &groups,
        &Scope::default(),
        env,
        None,
        &locks,
    ) {
        let sql = format!(
            "SELECT service, kind, count(*) FROM (SELECT service, kind FROM service_titles WHERE {} GROUP BY service, kind, fkey, ryear)
             GROUP BY service, kind",
            w.on("")
        );
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(params_from_iter(w.args.iter()), |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?;
        for row in rows {
            let (s, k, n): (i64, i64, i64) = row?;
            counts.insert((s, k), n);
        }
    }
    let mut out = Vec::new();
    for service in ServiceId::ALL {
        let code = i64::from(service.index());
        let movies = counts.get(&(code, 0)).copied().unwrap_or(0);
        let series = counts.get(&(code, 1)).copied().unwrap_or(0);
        if movies + series == 0 {
            continue;
        }
        let feeding: Vec<&Group> = groups
            .iter()
            .filter(|g| g.service == service && g.feeds_tab())
            .collect();
        let live_channels = live_channels(conn, &feeding, env, &locks)?;
        out.push(ServiceSummary {
            id: service,
            movies,
            series,
            live_channels,
            groups: feeding.len() as i64,
        });
    }
    // Stable: equal counts keep service order.
    out.sort_by_key(|s| std::cmp::Reverse(s.movies + s.series));
    Ok(out)
}

/// Channels of the live groups among `feeding`, less locked channels in
/// hide mode.
fn live_channels(
    conn: &Connection,
    feeding: &[&Group],
    env: &QueryEnv,
    locks: &BTreeMap<(String, ContentType), Vec<String>>,
) -> CoreResult<i64> {
    let mut n = 0;
    for g in feeding
        .iter()
        .filter(|g| g.content_type == ContentType::Live)
    {
        n += g.item_count;
        if env.hide.is_some() && locks.contains_key(&(g.source_id.clone(), ContentType::Live)) {
            let locked: i64 = conn
                .prepare_cached(
                    "SELECT count(*) FROM parental_locks pl CROSS JOIN items i
                       ON i.source_id = pl.source_id AND i.content_type = pl.content_type AND i.item_id = pl.target_id
                     WHERE pl.source_id = ?1 AND pl.content_type = 'live' AND pl.kind = 'item' AND i.category_id = ?2",
                )?
                .query_row(params![g.source_id, g.category_id], |r| r.get(0))?;
            n -= locked;
        }
    }
    Ok(n.max(0))
}

/// Every group matched to `service`, hidden and left-out ones flagged;
/// locked and adult ones are left out in hide mode.
pub fn groups(
    conn: &Connection,
    service: ServiceId,
    env: &QueryEnv,
) -> CoreResult<Vec<ServiceGroup>> {
    Ok(load_groups(conn, Some(service), env)?
        .into_iter()
        .filter(|g| !g.locked)
        .map(|g| ServiceGroup {
            source_id: g.source_id,
            content_type: g.content_type,
            category_id: g.category_id,
            name: g.name,
            item_count: g.item_count,
            facets: g.facets.to_vec(),
            lang: g.lang,
            excluded: g.excluded,
            hidden: g.hidden,
        })
        .collect())
}

// ---------------------------------------------------------------------------
// Membership: continue watching and My List
// ---------------------------------------------------------------------------

/// The movie and series groups feeding the tab of `service`, by
/// `(source, type, category)`.
fn member_groups(
    conn: &Connection,
    service: ServiceId,
    env: &QueryEnv,
) -> CoreResult<HashSet<(String, ContentType, String)>> {
    Ok(load_groups(conn, Some(service), env)?
        .into_iter()
        .filter(|g| g.feeds_tab() && g.is_title_group())
        .map(|g| (g.source_id, g.content_type, g.category_id))
        .collect())
}

/// The raw catalog title of item `r` when it is a title of a group in
/// `members`; `None` when it is not.
fn member_title(
    conn: &Connection,
    r: &ItemRef,
    members: &HashSet<(String, ContentType, String)>,
) -> CoreResult<Option<String>> {
    if kind_code(r.content_type).is_none() {
        return Ok(None);
    }
    let row: Option<(String, String)> = conn
        .prepare_cached(
            "SELECT category_id, title FROM items WHERE source_id = ?1 AND content_type = ?2 AND item_id = ?3",
        )?
        .query_row(
            params![r.source_id, r.content_type.as_str(), r.item_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .optional()?;
    Ok(row
        .filter(|(c, _)| members.contains(&(r.source_id.clone(), r.content_type, c.clone())))
        .map(|(_, title)| title))
}

/// Gives a stored snapshot the name `services.titles` shows for the same
/// item: [`title_name`] of the item's raw catalog title. The snapshot keeps
/// the title it was saved with when that name would be empty. Snapshots carry
/// no year, so there is no year to resolve.
fn rename_snapshot(snapshot: &mut ItemSnapshot, raw_title: &str) {
    let display = title_name(raw_title).display;
    if !display.trim().is_empty() {
        snapshot.title = display;
    }
}

/// `positions.continueWatching` entries whose item belongs to `service`,
/// in the same order. Each snapshot's title is the clean name the tab shows
/// (the one `services.titles` gives the item), not the provider's decorated
/// title; an entry without a snapshot comes back as it is. The stored rows
/// are not changed, so `positions.continueWatching` still answers with the
/// saved title.
pub fn continue_watching(
    conn: &Connection,
    service: ServiceId,
    limit: Option<i64>,
    env: &QueryEnv,
) -> CoreResult<Vec<PlaybackPosition>> {
    let limit = limit
        .unwrap_or(CONTINUE_DEFAULT_LIMIT)
        .clamp(1, CONTINUE_MAX_LIMIT) as usize;
    let members = member_groups(conn, service, env)?;
    if members.is_empty() {
        return Ok(Vec::new());
    }
    let all = crate::userstate::continue_watching_filtered(
        conn,
        Some(crate::userstate::CONTINUE_MAX_LIMIT),
        env.hide,
    )?;
    let mut out = Vec::new();
    for mut p in all {
        if out.len() == limit {
            break;
        }
        if let Some(raw) = member_title(conn, &p.item_ref, &members)? {
            if let Some(snapshot) = p.snapshot.as_mut() {
                rename_snapshot(snapshot, &raw);
            }
            out.push(p);
        }
    }
    Ok(out)
}

/// `watchlist.list {}` entries whose item belongs to `service`, in the
/// same order. Each snapshot's title is the clean name the tab shows (the
/// one `services.titles` gives the item), not the provider's decorated
/// title. The stored rows are not changed, so `watchlist.list` still answers
/// with the saved title.
pub fn my_list(
    conn: &Connection,
    service: ServiceId,
    env: &QueryEnv,
) -> CoreResult<Vec<WatchlistEntry>> {
    let members = member_groups(conn, service, env)?;
    if members.is_empty() {
        return Ok(Vec::new());
    }
    let mut out = Vec::new();
    for mut e in crate::watchlist::list_filtered(conn, None, None, env.hide)? {
        if let Some(raw) = member_title(conn, &e.item_ref, &members)? {
            rename_snapshot(&mut e.snapshot, &raw);
            out.push(e);
        }
    }
    Ok(out)
}

/// Distinct titles of `service` under a scope, per kind: (movies, series).
/// The probe uses it to compare language scopes.
pub fn count_titles(
    conn: &Connection,
    service: ServiceId,
    scope: &Scope,
    env: &QueryEnv,
) -> CoreResult<(i64, i64)> {
    let mut counts = [0i64; 2];
    for (i, kind) in [ServiceKind::Movie, ServiceKind::Series]
        .into_iter()
        .enumerate()
    {
        let q = TitlesQuery {
            scope: Scope {
                kind: Some(kind),
                ..scope.clone()
            },
            limit: Some(1),
            ..TitlesQuery::default()
        };
        counts[i] = titles(conn, service, &q, env)?.total;
    }
    Ok((counts[0], counts[1]))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(title: &str) -> ItemSnapshot {
        ItemSnapshot {
            title: title.into(),
            subtitle: None,
            poster_url: None,
            content_type: ContentType::Movie,
        }
    }

    #[test]
    fn a_snapshot_takes_the_clean_name_unless_it_is_empty() {
        let mut s = snapshot("saved");
        rename_snapshot(&mut s, "4K-D+ - Harbor Lights (2026) (US)");
        assert_eq!(s.title, "Harbor Lights");
        let mut s = snapshot("saved");
        rename_snapshot(&mut s, "   ");
        assert_eq!(s.title, "saved");
    }
}
