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
use super::index::{kind_code, shown_name};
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
/// A scope whose groups hold less than one in this many of the copies its
/// services and kinds have is read from those groups' copies alone; a
/// wider one walks the title rows. Grouping copies costs several times a
/// step of the walk, so the walk wins well before half.
const NARROW_SHARE: i64 = 4;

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
// The conditions of a scope
// ---------------------------------------------------------------------------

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

/// A scope resolved against the groups of the services it covers, as SQL
/// conditions on `service_keys` or `service_copies` rows (both carry the
/// columns tested). `§` stands where a table alias goes, and every value is
/// a numbered parameter (`?1`, `?2`), so one statement can test the same
/// conditions on several aliases and bind them once.
struct Filter {
    /// Conditions on the title key: its service, kind and year and the
    /// search words, the same for every copy of a title.
    key_sql: String,
    /// Conditions on one copy: its group (hidden, left out, locked,
    /// language, facet), its English-only verdict and an item lock. Empty
    /// when the scope keeps every copy, so each title shows its preferred
    /// copy.
    copy_sql: String,
    /// The values of the numbered parameters, in order.
    args: Vec<SqlValue>,
    /// The groups the scope keeps, when they hold a small share of the
    /// copies ([`NARROW_SHARE`]): the scope's titles are then cheapest to
    /// read from those groups' copies alone ([`narrow_titles`]).
    narrow: Option<Vec<i64>>,
}

impl Filter {
    fn key(&self, alias: &str) -> String {
        self.key_sql.replace('§', alias)
    }
    fn copy(&self, alias: &str) -> String {
        if self.copy_sql.is_empty() {
            "1".to_string()
        } else {
            self.copy_sql.replace('§', alias)
        }
    }
    /// The copy conditions on the preferred copy of the title of the copy
    /// at `alias`, read from the copy's own `best_*` columns.
    fn copy_of_best(&self, alias: &str) -> String {
        if self.copy_sql.is_empty() {
            return "1".to_string();
        }
        self.copy_sql
            .replace("§item_id", &format!("{alias}best_item_id"))
            .replace("§gid", &format!("{alias}best_gid"))
            .replace("§non_english", &format!("{alias}best_non_english"))
            .replace("§locked", &format!("{alias}best_locked"))
    }
    /// Both, on one alias.
    fn on(&self, alias: &str) -> String {
        format!("{} AND {}", self.key(alias), self.copy(alias))
    }
    /// True when the scope can leave a title's preferred copy out while
    /// keeping another: then that title shows another copy.
    fn displaces(&self) -> bool {
        !self.copy_sql.is_empty()
    }
    /// A new numbered parameter for `value`.
    fn param(&mut self, value: SqlValue) -> String {
        self.args.push(value);
        format!("?{}", self.args.len())
    }
}

/// The scope's conditions over the groups of `services` (one, or all for
/// `services.list`), or `None` when no group is in scope and the answer is
/// empty.
#[allow(clippy::too_many_arguments)]
fn scope_filter(
    services: &[ServiceId],
    kinds: &[ServiceKind],
    groups: &[Group],
    scope: &Scope,
    env: &QueryEnv,
    search: Option<&[String]>,
) -> Option<Filter> {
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
    let mut f = Filter {
        key_sql: String::new(),
        copy_sql: String::new(),
        args: Vec::new(),
        narrow: None,
    };
    let codes: Vec<i64> = services.iter().map(|s| i64::from(s.index())).collect();
    if codes.len() == 1 {
        let _ = write!(f.key_sql, "§service = {}", codes[0]);
    } else {
        let _ = write!(f.key_sql, "§service IN ({})", int_list(codes));
    }
    let kind_codes: Vec<i64> = kind_types.iter().filter_map(|ct| kind_code(*ct)).collect();
    if kind_codes.len() == 1 {
        let _ = write!(f.key_sql, " AND §kind = {}", kind_codes[0]);
    } else {
        let _ = write!(f.key_sql, " AND §kind IN ({})", int_list(kind_codes));
    }
    if scope.year_from.is_some() || scope.year_to.is_some() {
        let from = scope.year_from.unwrap_or(1);
        let to = scope.year_to.unwrap_or(9999);
        let _ = write!(f.key_sql, " AND §ryear BETWEEN {} AND {}", from.max(1), to);
    }
    for w in search.unwrap_or_default() {
        let p = f.param(SqlValue::Text(w.clone()));
        let _ = write!(f.key_sql, " AND instr(§fkey, {p}) > 0");
    }

    let mut copy: Vec<String> = Vec::new();
    // Every copy of these services and kinds belongs to a candidate group,
    // so the shorter of "allowed" and "left out" says the same.
    let blocked: Vec<i64> = candidates
        .iter()
        .filter(|g| !allowed.iter().any(|a| a.gid == g.gid))
        .map(|g| g.gid)
        .collect();
    if !blocked.is_empty() {
        let gids: Vec<i64> = allowed.iter().map(|g| g.gid).collect();
        if blocked.len() <= allowed.len() {
            copy.push(format!("§gid NOT IN ({})", int_list(blocked)));
        } else {
            copy.push(format!("§gid IN ({})", int_list(gids.iter().copied())));
        }
        let items = |gs: &[&Group]| gs.iter().map(|g| g.item_count.max(0)).sum::<i64>();
        if items(&allowed) * NARROW_SHARE < items(&candidates) {
            f.narrow = Some(gids);
        }
    }
    if matches!(lang, LangScope::English) {
        copy.push("§non_english = 0".to_string());
    }
    if env.hide.is_some() {
        copy.push("§locked = 0".to_string());
    }
    f.copy_sql = copy.join(" AND ");
    Some(f)
}

fn scope_kinds(kind: Option<ServiceKind>) -> Vec<ServiceKind> {
    match kind {
        Some(k) => vec![k],
        None => vec![ServiceKind::Movie, ServiceKind::Series],
    }
}

/// Columns of [`displaced`] and [`narrow_titles`]: one row per title with
/// the copy it shows (the first kept copy in key order) and the copies the
/// scope keeps.
const TITLE_COLUMNS: &str =
    "c.gid AS gid, c.item_id AS item_id, c.added AS added, c.rating AS rating,
     c.backdrop AS backdrop, c.added IS NOT NULL AS has_added, c.ryear <> 0 AS has_year,
     count(*) AS copies, min(c.rank) AS r";

/// The titles of a scope whose preferred copy the scope leaves out while it
/// keeps another copy, with the copy each shows instead. Read from the
/// index of the copies that are not preferred, which also holds what the
/// scope tests of the preferred copy: one index scan in key order, no
/// title read and no sort. Columns: `service, kind, fkey, ryear`, then
/// [`TITLE_COLUMNS`].
fn displaced(f: &Filter) -> String {
    format!(
        "SELECT c.service AS service, c.kind AS kind, c.fkey AS fkey, c.ryear AS ryear, {TITLE_COLUMNS}
         FROM service_copies c INDEXED BY idx_service_copies_other
         WHERE c.best = 0 AND {} AND NOT ({})
         GROUP BY c.service, c.kind, c.fkey, c.ryear",
        f.on("c."),
        f.copy_of_best("c."),
    )
}

/// Every title of a narrow scope ([`Filter::narrow`]) read from the copies
/// of its groups alone, through the group index that holds every column a
/// page shows: no title row is read. Columns as [`displaced`].
fn narrow_titles(f: &Filter, gids: &[i64]) -> String {
    format!(
        "SELECT c.service AS service, c.kind AS kind, c.fkey AS fkey, c.ryear AS ryear, {TITLE_COLUMNS}
         FROM service_copies c INDEXED BY idx_service_copies_gid
         WHERE c.gid IN ({}) AND {}
         GROUP BY c.service, c.kind, c.fkey, c.ryear",
        int_list(gids.iter().copied()),
        f.on("c."),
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
    let words = search_words(q.search.as_deref());
    let Some(f) = scope_filter(
        &[service],
        &scope_kinds(q.scope.kind),
        &groups,
        &q.scope,
        env,
        words.as_deref(),
    ) else {
        return Ok(Page::empty(offset, limit));
    };
    let (picked, counted) = page_rows(conn, &f, q, offset, limit, service)?;
    let total = match counted {
        Some(total) => total,
        // A short first page holds the whole scope.
        None if offset == 0 && !picked.is_empty() && (picked.len() as i64) < limit => {
            picked.len() as i64
        }
        None => count_titles_in(conn, &f, q)?,
    };
    let by_gid: HashMap<i64, &Group> = groups.iter().map(|g| (g.gid, g)).collect();
    let mut items = Vec::with_capacity(picked.len());
    for p in picked {
        // The index and the catalog are read in one snapshot that the
        // freshness check passed, so both lookups find their row; a miss
        // is skipped rather than failing the page.
        let Some(g) = by_gid.get(&p.gid) else {
            continue;
        };
        let r = ItemRef::new(g.source_id.clone(), g.content_type, p.item_id);
        let Some(named) = crate::catalog::get_named(conn, &r)? else {
            continue;
        };
        items.push(ServiceTitle {
            item: to_item(named, p.ryear, &p.fkey),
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

/// Distinct titles of a scope, with the shown-copy filters applied: those
/// whose preferred copy is in scope, plus the displaced ones.
fn count_titles_in(conn: &Connection, f: &Filter, q: &TitlesQuery) -> CoreResult<i64> {
    if let Some(gids) = &f.narrow {
        return Ok(conn
            .prepare_cached(&format!(
                "SELECT count(*) FROM ({}) WHERE 1{}",
                narrow_titles(f, gids),
                shown_copy_filters(q, ""),
            ))?
            .query_row(params_from_iter(f.args.iter()), |r| r.get(0))?);
    }
    if f.copy_sql.contains("§gid") {
        // A scope that leaves groups out can displace many titles; one
        // scan of the copies in key order counts the scope without sorting
        // them, at a cost that does not grow with how many are displaced.
        return Ok(conn
            .prepare_cached(&format!(
                "SELECT count(*) FROM (SELECT rating, backdrop, min(rank)
                   FROM service_copies c WHERE {} GROUP BY c.service, c.kind, c.fkey, c.ryear) WHERE 1{}",
                f.on("c."),
                shown_copy_filters(q, ""),
            ))?
            .query_row(params_from_iter(f.args.iter()), |r| r.get(0))?);
    }
    let mut total: i64 = conn
        .prepare_cached(&format!(
            "SELECT count(*) FROM service_keys k WHERE {}{}",
            f.on("k."),
            shown_copy_filters(q, "k."),
        ))?
        .query_row(params_from_iter(f.args.iter()), |r| r.get(0))?;
    if f.displaces() {
        total += conn
            .prepare_cached(&format!(
                "SELECT count(*) FROM ({}) WHERE 1{}",
                displaced(f),
                shown_copy_filters(q, ""),
            ))?
            .query_row(params_from_iter(f.args.iter()), |r| r.get::<_, i64>(0))?;
    }
    Ok(total)
}

/// The `service_keys` index a page walks for an order and direction, and
/// the ORDER BY it is in. Ties break on the title key ascending in both
/// directions; titles without a date or a year come last in both.
fn walk_order(sort: ServiceSort, dir: SortDir) -> (&'static str, &'static str) {
    match (sort, dir) {
        (ServiceSort::Added, SortDir::Desc) => (
            "idx_service_keys_added_desc",
            "added DESC, fkey, ryear, kind",
        ),
        (ServiceSort::Added, SortDir::Asc) => (
            "idx_service_keys_added_asc",
            "has_added DESC, added, fkey, ryear, kind",
        ),
        (ServiceSort::Rating, SortDir::Desc) => (
            "idx_service_keys_rating_desc",
            "rating DESC, fkey, ryear, kind",
        ),
        (ServiceSort::Rating, SortDir::Asc) => {
            ("idx_service_keys_rating_asc", "rating, fkey, ryear, kind")
        }
        // Titles without a year have ryear 0, last in a descending walk.
        (ServiceSort::Year, SortDir::Desc) => {
            ("idx_service_keys_year_desc", "ryear DESC, fkey, kind")
        }
        (ServiceSort::Year, SortDir::Asc) => (
            "idx_service_keys_year_asc",
            "has_year DESC, ryear, fkey, kind",
        ),
        (ServiceSort::Name, SortDir::Asc) => ("idx_service_keys_name_asc", "fkey, ryear, kind"),
        (ServiceSort::Name, SortDir::Desc) => {
            ("idx_service_keys_name_desc", "fkey DESC, ryear, kind")
        }
    }
}

/// The shown copy of one title on a page.
struct Picked {
    gid: i64,
    item_id: String,
    /// The title key's name part; it carries the origin tag of a title
    /// that tagged copies keep apart.
    fkey: String,
    /// The title key's year after resolution; 0 when it has none.
    ryear: i64,
    copies: i64,
}

/// The shown copies of one page, and the scope's title count when the page
/// query found it on the way.
///
/// Titles whose preferred copy is in scope come from a walk of the
/// `service_keys` index of the order, one row per title, which stops once
/// the page is full. When the scope can leave a preferred copy out, the
/// titles it displaces ([`displaced`]) are merged into that walk in the
/// same order. A narrow scope reads its groups' copies instead
/// ([`narrow_titles`]) and counts them in the same statement.
fn page_rows(
    conn: &Connection,
    f: &Filter,
    q: &TitlesQuery,
    offset: i64,
    limit: i64,
    service: ServiceId,
) -> CoreResult<(Vec<Picked>, Option<i64>)> {
    let default_dir = if q.sort == ServiceSort::Name {
        SortDir::Asc
    } else {
        SortDir::Desc
    };
    let (index, order) = walk_order(q.sort, q.dir.unwrap_or(default_dir));
    if let Some(gids) = &f.narrow {
        let sql = format!(
            "SELECT kind, fkey, ryear, gid, item_id, copies, count(*) OVER ()
             FROM ({}) WHERE 1{}
             ORDER BY {order} LIMIT {limit} OFFSET {offset}",
            narrow_titles(f, gids),
            shown_copy_filters(q, ""),
        );
        let mut total = None;
        let mut out = Vec::new();
        let mut stmt = conn.prepare_cached(&sql)?;
        let mut rows = stmt.query(params_from_iter(f.args.iter()))?;
        while let Some(r) = rows.next()? {
            total = Some(r.get(6)?);
            out.push(Picked {
                gid: r.get(3)?,
                item_id: r.get(4)?,
                fkey: r.get(1)?,
                ryear: r.get(2)?,
                copies: r.get(5)?,
            });
        }
        return Ok((out, total));
    }
    let walk = format!(
        "SELECT k.kind AS kind, k.fkey AS fkey, k.ryear AS ryear, k.gid AS gid, k.item_id AS item_id,
                k.added AS added, k.rating AS rating, k.has_added AS has_added, k.has_year AS has_year,
                k.copies AS copies
         FROM service_keys k INDEXED BY {index}
         WHERE {}{}",
        f.on("k."),
        shown_copy_filters(q, "k."),
    );
    let sql = if f.displaces() {
        // Only the first `offset + limit` displaced titles can reach the
        // page, so their arm keeps that many (a bounded sort, not a sort of
        // every displaced title).
        format!(
            "{walk}
             UNION ALL
             SELECT * FROM (
               SELECT kind, fkey, ryear, gid, item_id, added, rating, has_added, has_year, copies
               FROM ({}) WHERE 1{}
               ORDER BY {order} LIMIT {})
             ORDER BY {order} LIMIT {limit} OFFSET {offset}",
            displaced(f),
            shown_copy_filters(q, ""),
            offset + limit,
        )
    } else {
        format!("{walk} ORDER BY {order} LIMIT {limit} OFFSET {offset}")
    };
    let rows: Vec<(i64, String, i64, i64, String, i64)> = {
        let mut stmt = conn.prepare_cached(&sql)?;
        let rows = stmt.query_map(params_from_iter(f.args.iter()), |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(9)?,
            ))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    // A title's copies in scope: all of them when the scope keeps every
    // copy, else a short range of the clustered copies.
    let n = f.args.len();
    let mut count = conn.prepare_cached(&format!(
        "SELECT count(*) FROM service_copies c
         WHERE c.service = ?{} AND c.kind = ?{} AND c.fkey = ?{} AND c.ryear = ?{} AND {}",
        n + 1,
        n + 2,
        n + 3,
        n + 4,
        f.copy("c."),
    ))?;
    let mut out = Vec::with_capacity(rows.len());
    for (kind, fkey, ryear, gid, item_id, all) in rows {
        let copies = if f.displaces() && all > 1 {
            let mut a: Vec<SqlValue> = f.args.clone();
            a.extend([
                SqlValue::Integer(i64::from(service.index())),
                SqlValue::Integer(kind),
                SqlValue::Text(fkey.clone()),
                SqlValue::Integer(ryear),
            ]);
            count.query_row(params_from_iter(a.iter()), |r| r.get(0))?
        } else {
            all
        };
        out.push(Picked {
            gid,
            item_id,
            fkey,
            ryear,
            copies,
        });
    }
    Ok((out, None))
}

/// The item as `catalog.movies` / `catalog.series` return it, except
/// `titleBase` and `year`: the name the tab shows ([`shown_name`] of the raw
/// title, so cards and TMDB lookups get the clean name, with the origin tag
/// when tagged copies are kept apart) and the title key's resolved year
/// (`ryear`, 0 for none).
fn to_item(named: NamedRow, ryear: i64, fkey: &str) -> TitleItem {
    let name = shown_name(&named.row.title, fkey);
    let display = Some(name).filter(|d| !d.trim().is_empty());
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

/// Titles in scope per key year: (movies, series, rated).
type YearCounts = BTreeMap<i64, (i64, i64, i64)>;

/// Adds the rows of a `ryear, movies, series, rated` query to `counts`.
fn add_year_counts(
    conn: &Connection,
    sql: &str,
    args: &[SqlValue],
    counts: &mut YearCounts,
) -> CoreResult<()> {
    let mut stmt = conn.prepare_cached(sql)?;
    let rows = stmt.query_map(params_from_iter(args.iter()), |r| {
        Ok((
            r.get::<_, i64>(0)?,
            r.get::<_, Option<i64>>(1)?.unwrap_or(0),
            r.get::<_, Option<i64>>(2)?.unwrap_or(0),
            r.get::<_, Option<i64>>(3)?.unwrap_or(0),
        ))
    })?;
    for row in rows {
        let (year, movies, series, rated) = row?;
        let e = counts.entry(year).or_default();
        e.0 += movies;
        e.1 += series;
        e.2 += rated;
    }
    Ok(())
}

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
    let Some(f) = scope_filter(&[service], &scope_kinds(kind), &groups, &scope, env, None) else {
        return Ok(Vec::new());
    };
    // Titles per key year, kind and rating: one walk of the year index
    // (already in year order, so the grouping needs no sort), plus the
    // displaced titles.
    let mut per_year = YearCounts::new();
    let per_year_sql = |from: String| {
        format!(
            "SELECT ryear, sum(kind = 0), sum(kind = 1), sum(rating IS NOT NULL) FROM ({from}) GROUP BY ryear"
        )
    };
    if let Some(gids) = &f.narrow {
        add_year_counts(
            conn,
            &per_year_sql(narrow_titles(&f, gids)),
            &f.args,
            &mut per_year,
        )?;
    } else {
        add_year_counts(
            conn,
            &format!(
                "SELECT ryear, sum(kind = 0), sum(kind = 1), sum(rating IS NOT NULL)
                 FROM service_keys k INDEXED BY idx_service_keys_year_desc WHERE {} GROUP BY ryear",
                f.on("k.")
            ),
            &f.args,
            &mut per_year,
        )?;
    }
    if f.displaces() && f.narrow.is_none() {
        add_year_counts(conn, &per_year_sql(displaced(&f)), &f.args, &mut per_year)?;
    }
    let (movies, series, rated) = per_year
        .values()
        .fold((0, 0, 0), |a, v| (a.0 + v.0, a.1 + v.1, a.2 + v.2));
    let total = movies + series;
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
    // A title is in a facet row when any of its copies in scope is in a
    // group with that facet: the distinct keys of those groups' copies.
    let in_scope: Vec<&Group> = groups
        .iter()
        .filter(|g| g.feeds_tab() && g.is_title_group())
        .collect();
    let mut facet_rows: Vec<(ServiceFacet, i64)> = Vec::new();
    for facet in ROW_FACETS {
        let gids: Vec<i64> = in_scope
            .iter()
            .filter(|g| has_facet(g.facets, facet))
            .map(|g| g.gid)
            .collect();
        if gids.is_empty() {
            continue;
        }
        let n: i64 = conn
            .prepare_cached(&format!(
                "SELECT count(*) FROM (SELECT DISTINCT c.kind, c.fkey, c.ryear
                   FROM service_copies c INDEXED BY idx_service_copies_gid
                   WHERE c.gid IN ({}) AND {})",
                int_list(gids),
                f.on("c.")
            ))?
            .query_row(params_from_iter(f.args.iter()), |r| r.get(0))?;
        if n >= if facet.is_brand() { 1 } else { FACET_ROW_MIN } {
            facet_rows.push((facet, n));
        }
    }
    // Count descending; equal counts keep the facet order (stable sort).
    facet_rows.sort_by_key(|r| std::cmp::Reverse(r.1));
    for (facet, n) in facet_rows {
        out.push(row(
            format!("facet-{}", facet.as_str()),
            kind,
            Some(facet),
            None,
            ServiceSort::Added,
            n,
        ));
    }
    let mut years: Vec<(i64, i64)> = per_year
        .iter()
        .filter(|(y, _)| **y != 0)
        .map(|(y, c)| (*y, c.0 + c.1))
        .filter(|(_, n)| *n >= YEAR_ROW_MIN)
        .collect();
    years.sort_by_key(|(y, _)| std::cmp::Reverse(*y));
    for (year, n) in years.into_iter().take(YEAR_ROWS) {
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
    if let Some(f) = scope_filter(
        &ServiceId::ALL,
        &[ServiceKind::Movie, ServiceKind::Series],
        &groups,
        &Scope::default(),
        env,
        None,
    ) {
        let mut sqls = vec![match &f.narrow {
            Some(gids) => format!(
                "SELECT service, kind, count(*) FROM ({}) GROUP BY service, kind",
                narrow_titles(&f, gids)
            ),
            None => format!(
                "SELECT service, kind, count(*) FROM service_keys k WHERE {} GROUP BY service, kind",
                f.on("k.")
            ),
        }];
        if f.displaces() && f.narrow.is_none() {
            sqls.push(format!(
                "SELECT service, kind, count(*) FROM ({}) GROUP BY service, kind",
                displaced(&f)
            ));
        }
        for sql in sqls {
            let mut stmt = conn.prepare_cached(&sql)?;
            let rows = stmt.query_map(params_from_iter(f.args.iter()), |r| {
                Ok((r.get(0)?, r.get(1)?, r.get(2)?))
            })?;
            for row in rows {
                let (s, k, n): (i64, i64, i64) = row?;
                *counts.entry((s, k)).or_default() += n;
            }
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
/// `(source, type, category)`, with their index ids.
fn member_groups(
    conn: &Connection,
    service: ServiceId,
    env: &QueryEnv,
) -> CoreResult<HashMap<(String, ContentType, String), i64>> {
    Ok(load_groups(conn, Some(service), env)?
        .into_iter()
        .filter(|g| g.feeds_tab() && g.is_title_group())
        .map(|g| ((g.source_id, g.content_type, g.category_id), g.gid))
        .collect())
}

/// What a member item is called: its raw catalog title and its copy's
/// title key (empty when the index has no row for it).
struct MemberTitle {
    raw: String,
    fkey: String,
}

/// The raw catalog title and title key of item `r` when it is a title of a
/// group in `members`; `None` when it is not.
fn member_title(
    conn: &Connection,
    r: &ItemRef,
    members: &HashMap<(String, ContentType, String), i64>,
) -> CoreResult<Option<MemberTitle>> {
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
    let Some((category, raw)) = row else {
        return Ok(None);
    };
    let Some(gid) = members.get(&(r.source_id.clone(), r.content_type, category)) else {
        return Ok(None);
    };
    let fkey: String = conn
        .prepare_cached("SELECT fkey FROM service_copies WHERE gid = ?1 AND item_id = ?2")?
        .query_row(params![gid, r.item_id], |row| row.get(0))
        .optional()?
        .unwrap_or_default();
    Ok(Some(MemberTitle { raw, fkey }))
}

/// Gives a stored snapshot the name `services.titles` shows for the same
/// item: [`shown_name`] of the item's raw catalog title and title key. The
/// snapshot keeps the title it was saved with when that name would be
/// empty. Snapshots carry no year, so there is no year to resolve.
fn rename_snapshot(snapshot: &mut ItemSnapshot, raw_title: &str, fkey: &str) {
    let display = shown_name(raw_title, fkey);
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
        if let Some(m) = member_title(conn, &p.item_ref, &members)? {
            if let Some(snapshot) = p.snapshot.as_mut() {
                rename_snapshot(snapshot, &m.raw, &m.fkey);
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
        if let Some(m) = member_title(conn, &e.item_ref, &members)? {
            rename_snapshot(&mut e.snapshot, &m.raw, &m.fkey);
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
        rename_snapshot(&mut s, "4K-D+ - Harbor Lights (2026) (US)", "harbor lights");
        assert_eq!(s.title, "Harbor Lights");
        // A title that tagged copies keep apart shows its tag.
        let mut s = snapshot("saved");
        let split = format!("harbor lights{}US", super::super::index::TAG_SEPARATOR);
        rename_snapshot(&mut s, "4K-D+ - Harbor Lights (2026) (US)", &split);
        assert_eq!(s.title, "Harbor Lights (US)");
        let mut s = snapshot("saved");
        rename_snapshot(&mut s, "   ", "");
        assert_eq!(s.title, "saved");
    }
}
