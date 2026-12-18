//! The service index (migration 0032): which playlist groups name a
//! service, and one compact row per movie or series in them.
//!
//! The tables are derived from `categories` and `items` and rebuilt per
//! (source, content type). A pair is stale when what it was built from
//! moved on: the catalog stamp (`guide_catalog_stamp`, moved by every
//! write that adds or removes items), its categories' ids, names and
//! positions, or [`INDEX_VERSION`]. Builds that predate the index rewrite
//! catalogs without touching it, so staleness is always checked against
//! the catalog itself rather than trusted from the last build. A source
//! moved in the source order only has its copies' preference recomputed.
//!
//! The year of a title key is resolved across sources: a copy without a
//! year takes the year of the other copies of its folded title when they
//! all agree on one. That depends on other pairs, so it is redone over the
//! whole index after any change, including a source removal the cascades
//! carried out (noticed through a digest of the state rows).

use super::catalogue::{match_group, FacetSet, ServiceFacet, ServiceId};
use crate::catalog::language;
use crate::error::CoreResult;
use crate::model::ContentType;
use crate::state::AppState;
use once_cell::sync::Lazy;
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

/// Layout and rule version of the index rows. Raising it rebuilds every
/// pair on the next check, so a change to the matcher or to the row
/// format reaches databases indexed by an earlier build of this code.
///
/// 2: title keys, years and the English-only verdict come from the raw
/// title through the current rules; group languages read the local region
/// codes; `MAX` beside a country name is HBO Max.
pub const INDEX_VERSION: i64 = 2;

/// Content types the index covers: movies and series are titles; live
/// groups only list and count channels.
pub const INDEXED_TYPES: [ContentType; 3] =
    [ContentType::Movie, ContentType::Series, ContentType::Live];

/// Extension key of the lock that keeps one refresh running at a time.
const LOCK_KEY: &str = "services_index_lock";

/// `kind` column value of a content type (movies 0, series 1).
pub fn kind_code(ct: ContentType) -> Option<i64> {
    match ct {
        ContentType::Movie => Some(0),
        ContentType::Series => Some(1),
        _ => None,
    }
}

/// The content type of a `kind` column value.
pub fn kind_type(code: i64) -> ContentType {
    if code == 1 {
        ContentType::Series
    } else {
        ContentType::Movie
    }
}

// ---------------------------------------------------------------------------
// Copy preference
// ---------------------------------------------------------------------------

const SOURCE_SHIFT: u32 = 44;
const SOURCE_MAX: i64 = (1 << 14) - 1;
const CATEGORY_SHIFT: u32 = 24;
const CATEGORY_MAX: i64 = (1 << 20) - 1;
const ITEM_MAX: i64 = (1 << 24) - 1;

/// Rank of a group's language for the shown copy: English or untagged
/// first, then multi-subtitle, then any other language.
fn language_rank(lang: Option<&str>) -> i64 {
    match lang {
        None | Some("en") => 0,
        Some("multisub") => 1,
        Some(_) => 2,
    }
}

/// Rank of a group's picture or sound for the shown copy: plain first,
/// then Dolby Audio, HEVC, and 4K or Dolby Vision last (the heaviest
/// streams, shown only when the scope asks for them).
fn quality_rank(facets: FacetSet) -> i64 {
    if facets.contains(ServiceFacet::Uhd) || facets.contains(ServiceFacet::DolbyVision) {
        3
    } else if facets.contains(ServiceFacet::Hevc) {
        2
    } else if facets.contains(ServiceFacet::DolbyAudio) {
        1
    } else {
        0
    }
}

/// The copy preference as one integer, lower first: language, quality,
/// source order, category position, item position. One number lets the
/// de-duplicating query pick each title's copy with a single `min()`.
fn rank(lang: Option<&str>, facets: FacetSet, source: i64, category: i64, item: i64) -> i64 {
    (language_rank(lang) << 60)
        | (quality_rank(facets) << 58)
        | (source.clamp(0, SOURCE_MAX) << SOURCE_SHIFT)
        | (category.clamp(0, CATEGORY_MAX) << CATEGORY_SHIFT)
        | item.clamp(0, ITEM_MAX)
}

// ---------------------------------------------------------------------------
// Title keys
// ---------------------------------------------------------------------------

/// One trailing two-letter origin tag in parentheses: `Harbor Lights (US)`.
static ORIGIN_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s*\([A-Z]{2}\)\s*$").unwrap());

/// What a service tab calls a copy: its title key, the name a card shows
/// and the year its title carries.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TitleName {
    /// The folded display name: the de-duplication key without its year.
    pub key: String,
    /// The base title less one trailing origin tag.
    pub display: String,
    /// The year the title carries, if any.
    pub year: Option<i64>,
}

/// The name of a copy, read from its raw provider title through the
/// current [`crate::catalog::title_base`] (never from the stored
/// `items.title_base`, which the rules of the import that wrote it made).
///
/// The catalog's base keeps a trailing origin tag, since it tells local
/// versions apart in the catalog's own lists (`The Office (US)`). Service
/// groups are a different case: providers tag nearly every title of a
/// service group with its origin (`NF - Harbor Lights (2019) (US)`), while
/// another provider's copy of the same title has no tag, so the key and
/// the shown name drop one such tag. When the tag hid a year (`Harbor
/// Lights - 2019 (US) FHD`), the year is read from what is left.
pub fn title_name(title: &str) -> TitleName {
    let (base, mut year) = crate::catalog::title_base(title);
    let mut display = base;
    if let Some(m) = ORIGIN_TAG.find(&display) {
        let kept = display[..m.start()].trim_end().to_string();
        if !kept.is_empty() {
            display = kept;
            if year.is_none() {
                let (again, found) = crate::catalog::title_base(&display);
                if found.is_some() {
                    display = again;
                    year = found;
                }
            }
        }
    }
    let mut key = crate::epg::search::fold(display.trim());
    if key.is_empty() {
        key = crate::epg::search::fold(title.trim());
    }
    TitleName { key, display, year }
}

// ---------------------------------------------------------------------------
// Staleness
// ---------------------------------------------------------------------------

/// FNV-1a: a hash that stays the same across builds and toolchains, since
/// its values are stored.
#[derive(Clone, Copy)]
struct Fnv(u64);

impl Fnv {
    fn new() -> Self {
        Fnv(0xcbf2_9ce4_8422_2325)
    }
    fn bytes(&mut self, b: &[u8]) -> &mut Self {
        for byte in b {
            self.0 ^= u64::from(*byte);
            self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        }
        // A separator, so ("ab", "c") and ("a", "bc") differ.
        self.0 ^= 0xff;
        self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        self
    }
    fn int(&mut self, v: i64) -> &mut Self {
        self.bytes(&v.to_le_bytes())
    }
    fn value(self) -> i64 {
        self.0 as i64
    }
}

/// What one (source, content type) is indexed from.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Facts {
    stamp: Option<i64>,
    categories: i64,
    source_position: i64,
}

/// What a check found to do for one pair.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Action {
    /// Rows missing or built from another catalog: rebuild the pair.
    Rebuild,
    /// Only the source moved in the source order: recompute preferences.
    Reposition,
}

/// The work a check found.
#[derive(Debug, Default)]
struct Plan {
    pairs: Vec<(String, ContentType, Action)>,
    /// Year resolution is out of date (a source went without the index
    /// seeing it).
    resolve: bool,
}

impl Plan {
    fn is_empty(&self) -> bool {
        self.pairs.is_empty() && !self.resolve
    }
}

/// Facts of every (source, indexed type) pair, from one read.
fn current_facts(conn: &Connection) -> CoreResult<BTreeMap<(String, ContentType), Facts>> {
    let mut out = BTreeMap::new();
    let sources: Vec<(String, i64)> = {
        let mut stmt = conn.prepare_cached("SELECT id, position FROM sources")?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?;
        rows.collect::<Result<_, _>>()?
    };
    let mut stamps: BTreeMap<(String, String), i64> = BTreeMap::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT source_id, content_type, stamp FROM guide_catalog_stamp WHERE content_type IN ('movie', 'series', 'live')",
        )?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        for row in rows {
            let (s, ct, stamp): (String, String, i64) = row?;
            stamps.insert((s, ct), stamp);
        }
    }
    let mut hashes: BTreeMap<(String, String), Fnv> = BTreeMap::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT source_id, content_type, category_id, name, position FROM categories
             WHERE content_type IN ('movie', 'series', 'live')
             ORDER BY source_id, content_type, category_id",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(r) = rows.next()? {
            let key = (r.get::<_, String>(0)?, r.get::<_, String>(1)?);
            let h = hashes.entry(key).or_insert_with(Fnv::new);
            h.bytes(r.get_ref(2)?.as_str().unwrap_or_default().as_bytes())
                .bytes(r.get_ref(3)?.as_str().unwrap_or_default().as_bytes())
                .int(r.get(4)?);
        }
    }
    for (id, position) in sources {
        for ct in INDEXED_TYPES {
            let key = (id.clone(), ct.as_str().to_string());
            out.insert(
                (id.clone(), ct),
                Facts {
                    stamp: stamps.get(&key).copied(),
                    categories: hashes.get(&key).copied().unwrap_or_else(Fnv::new).value(),
                    source_position: position,
                },
            );
        }
    }
    Ok(out)
}

/// One state row: the version and facts a pair was built from.
type StateRow = (i64, Facts);

fn state_rows(conn: &Connection) -> CoreResult<BTreeMap<(String, ContentType), StateRow>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source_id, content_type, version, stamp, categories, source_position FROM service_index_state",
    )?;
    let mut rows = stmt.query([])?;
    let mut out = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let ct: String = r.get(1)?;
        let Ok(ct) = ct.parse::<ContentType>() else {
            continue;
        };
        out.insert(
            (r.get(0)?, ct),
            (
                r.get(2)?,
                Facts {
                    stamp: r.get(3)?,
                    categories: r.get(4)?,
                    source_position: r.get(5)?,
                },
            ),
        );
    }
    Ok(out)
}

/// Digest of the state rows that year resolution depends on.
fn pairs_digest(conn: &Connection) -> CoreResult<i64> {
    let mut h = Fnv::new();
    for ((source, ct), (version, facts)) in state_rows(conn)? {
        h.bytes(source.as_bytes())
            .bytes(ct.as_str().as_bytes())
            .int(version)
            .int(facts.stamp.unwrap_or(i64::MIN))
            .int(i64::from(facts.stamp.is_some()))
            .int(facts.categories);
    }
    Ok(h.value())
}

fn stored_digest(conn: &Connection) -> CoreResult<Option<i64>> {
    Ok(conn
        .prepare_cached("SELECT pairs FROM service_index_meta WHERE id = 1")?
        .query_row([], |r| r.get(0))
        .optional()?)
}

fn plan(conn: &Connection) -> CoreResult<Plan> {
    let facts = current_facts(conn)?;
    let states = state_rows(conn)?;
    let mut plan = Plan::default();
    for ((source, ct), now) in &facts {
        let action = match states.get(&(source.clone(), *ct)) {
            None => Some(Action::Rebuild),
            Some((version, built))
                if *version != INDEX_VERSION
                    || built.stamp != now.stamp
                    || built.categories != now.categories =>
            {
                Some(Action::Rebuild)
            }
            Some((_, built)) if built.source_position != now.source_position => {
                Some(Action::Reposition)
            }
            Some(_) => None,
        };
        if let Some(a) = action {
            plan.pairs.push((source.clone(), *ct, a));
        }
    }
    // A state row with no source behind it is gone with the source's
    // cascade; anything else left over means the digest decides.
    plan.resolve = stored_digest(conn)? != Some(pairs_digest(conn)?);
    Ok(plan)
}

/// True when every pair is indexed from the catalog as it is now.
pub fn is_fresh(conn: &Connection) -> CoreResult<bool> {
    Ok(plan(conn)?.is_empty())
}

// ---------------------------------------------------------------------------
// Rebuild
// ---------------------------------------------------------------------------

/// What a refresh did, for logs and the probe.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct RefreshReport {
    /// Pairs rebuilt from their catalog.
    pub rebuilt: usize,
    /// Pairs whose source moved in the source order.
    pub repositioned: usize,
    /// Title rows written by the rebuilds.
    pub titles: usize,
    /// Copies whose title-key year changed in the resolution pass.
    pub years_resolved: usize,
}

/// Brings the whole index up to date, one write transaction per stale
/// pair, so a reader of another pair never waits on more than one pair's
/// rebuild. Idempotent: with nothing stale it only reads.
pub fn refresh(conn: &mut Connection) -> CoreResult<RefreshReport> {
    let plan = plan(conn)?;
    let mut report = RefreshReport::default();
    if plan.is_empty() {
        return Ok(report);
    }
    for (source, ct, action) in &plan.pairs {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        // The catalog may have moved since the check: read the facts again
        // under the write lock, so the state row matches the rows written.
        let Some(facts) = pair_facts(&tx, source, *ct)? else {
            // The source went meanwhile; its cascade removed the rows.
            continue;
        };
        match action {
            Action::Rebuild => {
                report.titles += rebuild_pair(&tx, source, *ct, &facts)?;
                report.rebuilt += 1;
            }
            Action::Reposition => {
                reposition(&tx, source, *ct, &facts)?;
                report.repositioned += 1;
            }
        }
        tx.commit()?;
    }
    if report.rebuilt > 0 || plan.resolve {
        let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
        report.years_resolved = resolve_years(&tx)?;
        let digest = pairs_digest(&tx)?;
        tx.execute(
            "INSERT INTO service_index_meta (id, pairs) VALUES (1, ?1)
             ON CONFLICT (id) DO UPDATE SET pairs = excluded.pairs",
            [digest],
        )?;
        tx.commit()?;
    }
    Ok(report)
}

/// The facts of one pair, or `None` when its source no longer exists.
fn pair_facts(conn: &Connection, source_id: &str, ct: ContentType) -> CoreResult<Option<Facts>> {
    let Some(position) = conn
        .prepare_cached("SELECT position FROM sources WHERE id = ?1")?
        .query_row([source_id], |r| r.get::<_, i64>(0))
        .optional()?
    else {
        return Ok(None);
    };
    let stamp = conn
        .prepare_cached(
            "SELECT stamp FROM guide_catalog_stamp WHERE source_id = ?1 AND content_type = ?2",
        )?
        .query_row(params![source_id, ct.as_str()], |r| r.get(0))
        .optional()?;
    let mut h = Fnv::new();
    let mut stmt = conn.prepare_cached(
        "SELECT category_id, name, position FROM categories WHERE source_id = ?1 AND content_type = ?2 ORDER BY category_id",
    )?;
    let mut rows = stmt.query(params![source_id, ct.as_str()])?;
    while let Some(r) = rows.next()? {
        h.bytes(r.get_ref(0)?.as_str().unwrap_or_default().as_bytes())
            .bytes(r.get_ref(1)?.as_str().unwrap_or_default().as_bytes())
            .int(r.get(2)?);
    }
    Ok(Some(Facts {
        stamp,
        categories: h.value(),
        source_position: position,
    }))
}

fn write_state(
    tx: &Transaction<'_>,
    source_id: &str,
    ct: ContentType,
    f: &Facts,
) -> CoreResult<()> {
    tx.prepare_cached(
        "INSERT INTO service_index_state (source_id, content_type, version, stamp, categories, source_position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6)
         ON CONFLICT (source_id, content_type) DO UPDATE SET version = excluded.version, stamp = excluded.stamp,
           categories = excluded.categories, source_position = excluded.source_position",
    )?
    .execute(params![
        source_id,
        ct.as_str(),
        INDEX_VERSION,
        f.stamp,
        f.categories,
        f.source_position
    ])?;
    Ok(())
}

/// Rewrites the groups and title rows of one pair. Returns the title rows
/// written.
fn rebuild_pair(
    tx: &Transaction<'_>,
    source_id: &str,
    ct: ContentType,
    facts: &Facts,
) -> CoreResult<usize> {
    tx.prepare_cached(
        "DELETE FROM service_titles WHERE gid IN (SELECT gid FROM service_groups WHERE source_id = ?1 AND content_type = ?2)",
    )?
    .execute(params![source_id, ct.as_str()])?;
    tx.prepare_cached("DELETE FROM service_groups WHERE source_id = ?1 AND content_type = ?2")?
        .execute(params![source_id, ct.as_str()])?;

    let categories: Vec<(String, String, i64)> = {
        let mut stmt = tx.prepare_cached(
            "SELECT category_id, name, position FROM categories WHERE source_id = ?1 AND content_type = ?2 ORDER BY position, category_id",
        )?;
        let rows = stmt.query_map(params![source_id, ct.as_str()], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    let kind = kind_code(ct);
    let mut titles = 0;
    let mut insert_group = tx.prepare_cached(
        "INSERT INTO service_groups (source_id, content_type, category_id, service, facets, lang) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    let mut items = tx.prepare_cached(
        "SELECT item_id, title, year, rating, added, backdrop_url, position
         FROM items WHERE source_id = ?1 AND content_type = ?2 AND category_id = ?3",
    )?;
    let mut insert_title = tx.prepare_cached(
        "INSERT OR IGNORE INTO service_titles (service, kind, fkey, ryear, rank, gid, item_id, year, added, rating, non_english, backdrop)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
    )?;
    for (category_id, name, position) in &categories {
        let Some(m) = match_group(name) else {
            continue;
        };
        if ct == ContentType::Live && m.brand_only {
            continue;
        }
        insert_group.execute(params![
            source_id,
            ct.as_str(),
            category_id,
            m.service.as_str(),
            i64::from(m.facets.0),
            m.lang
        ])?;
        let gid = tx.last_insert_rowid();
        let Some(kind) = kind else {
            continue;
        };
        let category = language::category_verdict(name);
        let mut rows = items.query(params![source_id, ct.as_str(), category_id])?;
        while let Some(r) = rows.next()? {
            let item_id: String = r.get(0)?;
            let title: String = r.get(1)?;
            // The stored base, year and verdict were written by the rules
            // of the import that stored the row; the current rules read
            // the raw title, so nothing waits for a re-import.
            let named = title_name(&title);
            let fkey = if named.key.is_empty() {
                // No letters to match on: keep the copy as a title of its own.
                format!("\u{1}{item_id}")
            } else {
                named.key
            };
            // The title's year first, so copies whose providers disagree on
            // the metadata year still meet; the provider's year otherwise.
            let year = named
                .year
                .or(r.get::<_, Option<i64>>(2)?)
                .filter(|y| (1..=9999).contains(y))
                .unwrap_or(0);
            let backdrop = r
                .get_ref(5)?
                .as_str_or_null()
                .ok()
                .flatten()
                .is_some_and(|b| !b.trim().is_empty());
            // `language::is_non_english(title, Some(name))`, with its
            // category half read once per group.
            let non_english = language::combine(language::title_verdict(&title), category);
            let rank = rank(
                m.lang,
                m.facets,
                facts.source_position,
                *position,
                r.get(6)?,
            );
            titles += insert_title.execute(params![
                i64::from(m.service.index()),
                kind,
                fkey,
                year,
                rank,
                gid,
                item_id,
                year,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<f64>>(3)?,
                non_english,
                backdrop
            ])?;
        }
    }
    write_state(tx, source_id, ct, facts)?;
    Ok(titles)
}

/// Recomputes the source-order part of the copy preference of one pair.
fn reposition(
    tx: &Transaction<'_>,
    source_id: &str,
    ct: ContentType,
    facts: &Facts,
) -> CoreResult<()> {
    let mask = !(SOURCE_MAX << SOURCE_SHIFT);
    let bits = facts.source_position.clamp(0, SOURCE_MAX) << SOURCE_SHIFT;
    tx.prepare_cached(
        "UPDATE service_titles SET rank = (rank & ?3) | ?4
         WHERE gid IN (SELECT gid FROM service_groups WHERE source_id = ?1 AND content_type = ?2)",
    )?
    .execute(params![source_id, ct.as_str(), mask, bits])?;
    write_state(tx, source_id, ct, facts)?;
    Ok(())
}

/// Gives each copy without a year the year of the other copies of its
/// folded title in the same service and kind, when they agree on exactly
/// one; otherwise it keeps no year and stays a title of its own. Returns
/// the copies whose key year changed.
fn resolve_years(tx: &Transaction<'_>) -> CoreResult<usize> {
    type Key = (i64, i64, String, i64, i64, i64, String);
    let changes: Vec<(Key, i64)> = {
        let mut stmt = tx.prepare_cached(
            "SELECT t.service, t.kind, t.fkey, t.ryear, t.rank, t.gid, t.item_id,
                    COALESCE((SELECT CASE WHEN min(y.year) = max(y.year) THEN min(y.year) END
                              FROM service_titles y
                              WHERE y.service = t.service AND y.kind = t.kind AND y.fkey = t.fkey AND y.year <> 0), 0)
             FROM service_titles t WHERE t.year = 0",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok((
                (
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ),
                r.get(7)?,
            ))
        })?;
        rows.filter_map(|row| match row {
            Ok((key, want)) if key.3 != want => Some(Ok((key, want))),
            Ok(_) => None,
            Err(e) => Some(Err(e)),
        })
        .collect::<Result<_, _>>()?
    };
    let mut update = tx.prepare_cached(
        "UPDATE service_titles SET ryear = ?8 WHERE service = ?1 AND kind = ?2 AND fkey = ?3 AND ryear = ?4 AND rank = ?5 AND gid = ?6 AND item_id = ?7",
    )?;
    for ((service, kind, fkey, ryear, rank, gid, item_id), want) in &changes {
        update.execute(params![
            service, kind, fkey, ryear, rank, gid, item_id, want
        ])?;
    }
    Ok(changes.len())
}

// ---------------------------------------------------------------------------
// Runtime
// ---------------------------------------------------------------------------

/// Makes sure the index matches the catalog before a command answers:
/// a read-only check, and when something is stale a refresh on the
/// background write gate. Concurrent callers share one refresh.
pub async fn ensure_fresh(state: &Arc<AppState>) -> CoreResult<()> {
    if state.db_call(|c| is_fresh(c)).await? {
        return Ok(());
    }
    refresh_now(state).await.map(|_| ())
}

/// Runs a refresh (one at a time per process) and returns what it did.
pub async fn refresh_now(state: &Arc<AppState>) -> CoreResult<RefreshReport> {
    let lock = state.ext_or_insert_with(LOCK_KEY, || Arc::new(tokio::sync::Mutex::new(())));
    let _running = lock.lock().await;
    let report = state
        .db_background(|c| {
            // Large libraries take a while; writers that meet the lock wait
            // longer instead of failing.
            let _long = crate::db::long_write();
            refresh(c)
        })
        .await?;
    if report.rebuilt > 0 || report.repositioned > 0 {
        tracing::info!(
            rebuilt = report.rebuilt,
            repositioned = report.repositioned,
            titles = report.titles,
            years_resolved = report.years_resolved,
            "service index refreshed"
        );
    }
    Ok(report)
}

/// Refreshes the index in the background, after an import or a restore
/// changed catalogs, so the first Streaming page request finds it ready.
pub fn spawn_reindex(state: &Arc<AppState>) {
    let weak = Arc::downgrade(state);
    tokio::spawn(async move {
        let Some(state) = weak.upgrade() else {
            return;
        };
        if let Err(e) = refresh_now(&state).await {
            tracing::warn!(error = %e, "service index refresh failed; the next Streaming request retries");
        }
    });
}

/// Services with at least one indexed group (any content type).
pub fn indexed_services(conn: &Connection) -> CoreResult<BTreeSet<ServiceId>> {
    let mut stmt = conn.prepare_cached("SELECT DISTINCT service FROM service_groups")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    let mut out = BTreeSet::new();
    for id in rows {
        if let Some(s) = ServiceId::parse(&id?) {
            out.insert(s);
        }
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rank_orders_language_then_quality_then_positions() {
        let plain = FacetSet::EMPTY;
        let mut uhd = FacetSet::EMPTY;
        uhd.insert(ServiceFacet::Uhd);
        let mut audio = FacetSet::EMPTY;
        audio.insert(ServiceFacet::DolbyAudio);
        let mut hevc = FacetSet::EMPTY;
        hevc.insert(ServiceFacet::Hevc);
        assert!(rank(None, plain, 9, 9, 9) < rank(Some("multisub"), plain, 0, 0, 0));
        assert!(rank(Some("en"), uhd, 0, 0, 0) < rank(Some("multisub"), plain, 0, 0, 0));
        assert!(rank(Some("multisub"), uhd, 0, 0, 0) < rank(Some("fr"), plain, 0, 0, 0));
        assert!(rank(None, plain, 5, 0, 0) < rank(None, audio, 0, 0, 0));
        assert!(rank(None, audio, 5, 0, 0) < rank(None, hevc, 0, 0, 0));
        assert!(rank(None, hevc, 5, 0, 0) < rank(None, uhd, 0, 0, 0));
        assert!(rank(None, plain, 0, 9, 9) < rank(None, plain, 1, 0, 0));
        assert!(rank(None, plain, 0, 0, 9) < rank(None, plain, 0, 1, 0));
        assert!(rank(None, plain, 0, 0, 0) < rank(None, plain, 0, 0, 1));
        // Out-of-range positions clamp instead of spilling into other parts.
        assert!(rank(None, plain, 0, 0, i64::MAX) < rank(None, plain, 0, 1, 0));
        assert!(rank(None, plain, 0, -5, 0) == rank(None, plain, 0, 0, 0));
        assert!(
            rank(
                Some("fr"),
                uhd,
                SOURCE_MAX + 9,
                CATEGORY_MAX + 9,
                ITEM_MAX + 9
            ) > 0
        );
    }

    #[track_caller]
    fn name(title: &str) -> (String, String, Option<i64>) {
        let n = title_name(title);
        (n.key, n.display, n.year)
    }

    #[test]
    fn title_keys_fold_the_base_title() {
        assert_eq!(title_name("The Crown").key, "the crown");
        assert_eq!(
            name("FR - Amélie (2001)"),
            ("amelie".into(), "Amélie".into(), Some(2001))
        );
        assert_eq!(title_name("  ").key, "");
    }

    /// Every provider shape the real-library probe found, with invented
    /// titles: decorated and plain copies of one title share a key.
    #[test]
    fn provider_shapes_share_the_plain_title_key() {
        let plain = ("harbor lights".to_string(), "Harbor Lights".to_string());
        for (raw, year) in [
            ("Harbor Lights (2026)", Some(2026)),
            ("D+ - Harbor Lights (2026)", Some(2026)),
            ("A+ - Harbor Lights (2026)", Some(2026)),
            ("P+ - Harbor Lights (2026)", Some(2026)),
            ("DSC+ - Harbor Lights (2026)", Some(2026)),
            ("4K-D+ - Harbor Lights (2026)", Some(2026)),
            ("4K-A+ - Harbor Lights (2026)", Some(2026)),
            ("Harbor Lights - 2026 [MULTI-SUB]", Some(2026)),
            ("NF - Harbor Lights (2019) (US)", Some(2019)),
            ("MAX - Harbor Lights (2022) (US)", Some(2022)),
            ("CR - Harbor Lights (2024) (JP)", Some(2024)),
            ("GE| Harbor Lights", None),
            ("SW| Harbor Lights - 2024", Some(2024)),
            ("QC - Harbor Lights (2023)", Some(2023)),
            ("PT - Harbor Lights (2026)", Some(2026)),
            // The origin tag hid a dash year; it is read once the tag goes.
            ("Harbor Lights - 2019 (US) FHD", Some(2019)),
        ] {
            let (key, display, y) = name(raw);
            assert_eq!((key, display), plain, "{raw:?}");
            assert_eq!(y, year, "year of {raw:?}");
        }
        assert_eq!(
            name("EN| 14TH - 2026"),
            ("14th".into(), "14TH".into(), Some(2026))
        );
    }

    #[test]
    fn only_one_trailing_two_letter_origin_tag_goes() {
        // One tag: the last.
        assert_eq!(
            title_name("Harbor Lights (UK) (US)").display,
            "Harbor Lights (UK)"
        );
        // Not two letters, not in capitals, or not at the end: part of the title.
        for raw in [
            "Harbor Lights (USA)",
            "Harbor Lights (us)",
            "Harbor Lights (US) Returns",
        ] {
            assert_eq!(title_name(raw).display, raw, "{raw:?}");
        }
        // A title that is only a tag keeps it.
        assert_eq!(title_name("(US)").display, "(US)");
    }

    #[test]
    fn fnv_is_stable() {
        // Stored values: this must never change between builds.
        assert_eq!(Fnv::new().value(), 0xcbf2_9ce4_8422_2325_u64 as i64);
        let a = Fnv::new().bytes(b"ab").bytes(b"c").value();
        let b = Fnv::new().bytes(b"a").bytes(b"bc").value();
        assert_ne!(a, b);
    }
}
