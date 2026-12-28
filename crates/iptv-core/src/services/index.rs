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
//! The title key of a copy is resolved across sources: a copy without a
//! year takes the year of the other copies of its folded title when they
//! agree on one, and copies whose origin tags differ (`(US)`, `(UK)`) stay
//! apart. That depends on other pairs, so it is redone for every service a
//! change touched, and for all of them after a source removal the cascades
//! carried out (noticed through a digest of the state rows). The same pass
//! writes `service_keys`, one row per title with its preferred copy, which
//! is what pages read. A parental item lock moves no key and no preference:
//! it only flips flags, which are written in place.

use super::catalogue::{match_group, FacetSet, ServiceFacet, ServiceId};
use crate::catalog::language;
use crate::error::CoreResult;
use crate::model::ContentType;
use crate::state::AppState;
use once_cell::sync::Lazy;
use regex::Regex;
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::sync::Arc;

/// Layout and rule version of the index rows. Raising it rebuilds every
/// pair on the next check, so a change to the matcher or to the row
/// format reaches databases indexed by an earlier build of this code.
///
/// 2: title keys, years and the English-only verdict come from the raw
/// title through the current rules; group languages read the local region
/// codes; `MAX` beside a country name is HBO Max.
///
/// 3: copies move to `service_copies` with their key parts and titles get
/// `service_keys`; title years alone make the key (provider years only
/// break ties); different origin tags keep copies apart; only country
/// codes count as origin tags; a dash prefix before a lone year is the
/// title; group languages read the local language words; Disney's linear
/// channels and "PRIME TIME" are not services.
pub const INDEX_VERSION: i64 = 3;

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
/// source order, category position, place in the category. One number lets the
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

/// One trailing two-letter tag in parentheses: `Harbor Lights (US)`. It is
/// an origin tag only when it names a country in [`ORIGIN_COUNTRIES`].
static ORIGIN_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s*\(([A-Z]{2})\)\s*$").unwrap());

/// Country codes providers use to tell national versions of a title apart.
/// Other two-letter tags are part of the title: `(II)` numbers a sequel,
/// `(TV)` marks a television version, `(OV)` an original-language cut.
pub const ORIGIN_COUNTRIES: [&str; 52] = [
    "US", "UK", "GB", "CA", "AU", "NZ", "IE", "FR", "DE", "ES", "IT", "NL", "BE", "SE", "NO", "DK",
    "FI", "IS", "PL", "PT", "BR", "MX", "AR", "CL", "CO", "JP", "KR", "CN", "HK", "TW", "IN", "TR",
    "RU", "IL", "ZA", "NG", "EG", "TH", "PH", "ID", "MY", "SG", "AT", "CH", "CZ", "HU", "RO", "GR",
    "UA", "SA", "AE", "PK",
];

/// Separator between a title key's base and the origin tag that keeps a
/// copy apart. It sorts before every character a folded name holds, so a
/// base and its tagged keys are adjacent in key order.
pub const TAG_SEPARATOR: char = '\u{1}';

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
    /// The origin tag the display name dropped (`"US"`), if any.
    pub tag: Option<String>,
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
    let mut tag = None;
    if let Some(c) = ORIGIN_TAG.captures(&display) {
        let start = c.get(0).map_or(display.len(), |m| m.start());
        let code = c.get(1).map_or("", |m| m.as_str());
        let kept = display[..start].trim_end().to_string();
        if !kept.is_empty() && ORIGIN_COUNTRIES.contains(&code) {
            tag = Some(code.to_string());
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
    TitleName {
        key,
        display,
        year,
        tag,
    }
}

/// The origin tag a resolved title key keeps its copies apart by, if any.
pub fn key_tag(fkey: &str) -> Option<&str> {
    fkey.find(TAG_SEPARATOR)
        .filter(|i| *i > 0)
        .map(|i| &fkey[i + TAG_SEPARATOR.len_utf8()..])
}

/// The name a title shows: the display name of its copy's raw title, with
/// the origin tag back when the title key keeps tagged copies apart.
pub fn shown_name(raw_title: &str, fkey: &str) -> String {
    let display = title_name(raw_title).display;
    match key_tag(fkey) {
        Some(tag) => format!("{display} ({tag})"),
        None => display,
    }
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
    /// Parental item locks of the pair changed: flag its copies again.
    Relock,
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

/// Digest of the state rows the resolution pass depends on: what the copies
/// were built from and the source order their preference holds.
fn pairs_digest(conn: &Connection) -> CoreResult<i64> {
    let mut h = Fnv::new();
    for ((source, ct), (version, facts)) in state_rows(conn)? {
        h.bytes(source.as_bytes())
            .bytes(ct.as_str().as_bytes())
            .int(version)
            .int(facts.stamp.unwrap_or(i64::MIN))
            .int(i64::from(facts.stamp.is_some()))
            .int(facts.categories)
            .int(facts.source_position);
    }
    Ok(h.value())
}

/// True when the last resolution pass saw the copies as they are now, but for
/// their locks: no rebuild or move committed since.
fn keys_resolved(conn: &Connection) -> CoreResult<bool> {
    Ok(stored_digest(conn)? == Some(pairs_digest(conn)?))
}

fn stored_digest(conn: &Connection) -> CoreResult<Option<i64>> {
    Ok(conn
        .prepare_cached("SELECT pairs FROM service_index_meta WHERE id = 1")?
        .query_row([], |r| r.get(0))
        .optional()?)
}

/// Hash of a pair's locked item ids, in id order.
fn locks_hash<'a>(ids: impl IntoIterator<Item = &'a str>) -> i64 {
    let mut h = Fnv::new();
    for id in ids {
        h.bytes(id.as_bytes());
    }
    h.value()
}

/// The parental item locks of every movie and series pair, hashed.
fn current_locks(conn: &Connection) -> CoreResult<BTreeMap<(String, ContentType), i64>> {
    let mut stmt = conn.prepare_cached(
        "SELECT source_id, content_type, target_id FROM parental_locks
         WHERE kind = 'item' AND content_type IN ('movie', 'series')
         ORDER BY source_id, content_type, target_id",
    )?;
    let mut rows = stmt.query([])?;
    let mut ids: BTreeMap<(String, ContentType), Vec<String>> = BTreeMap::new();
    while let Some(r) = rows.next()? {
        let Ok(ct) = r.get::<_, String>(1)?.parse::<ContentType>() else {
            continue;
        };
        ids.entry((r.get(0)?, ct)).or_default().push(r.get(2)?);
    }
    Ok(ids
        .into_iter()
        .map(|(k, v)| (k, locks_hash(v.iter().map(String::as_str))))
        .collect())
}

/// The lock hash each pair's copies were flagged from.
fn stored_locks(conn: &Connection) -> CoreResult<BTreeMap<(String, ContentType), i64>> {
    let mut stmt =
        conn.prepare_cached("SELECT source_id, content_type, locks FROM service_index_locks")?;
    let mut rows = stmt.query([])?;
    let mut out = BTreeMap::new();
    while let Some(r) = rows.next()? {
        if let Ok(ct) = r.get::<_, String>(1)?.parse::<ContentType>() {
            out.insert((r.get(0)?, ct), r.get(2)?);
        }
    }
    Ok(out)
}

fn plan(conn: &Connection) -> CoreResult<Plan> {
    let facts = current_facts(conn)?;
    let states = state_rows(conn)?;
    let locks = current_locks(conn)?;
    let flagged = stored_locks(conn)?;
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
        // A rebuild flags the copies itself.
        let key = (source.clone(), *ct);
        let want = locks.get(&key).copied().unwrap_or_else(|| locks_hash([]));
        if kind_code(*ct).is_some()
            && action != Some(Action::Rebuild)
            && flagged.get(&key) != Some(&want)
        {
            plan.pairs.push((source.clone(), *ct, Action::Relock));
        }
    }
    // A state row with no source behind it is gone with the source's
    // cascade; anything else left over means the digest decides.
    plan.resolve = !keys_resolved(conn)?;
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
    /// Copies whose title key changed in the resolution pass: a year found
    /// for them, or an origin tag that keeps them apart.
    pub years_resolved: usize,
}

/// The services whose title keys a refresh must resolve again.
#[derive(Debug, Default)]
struct Touched {
    /// Every service: a source went without the index seeing it.
    all: bool,
    /// Service codes ([`ServiceId::index`]).
    services: BTreeSet<i64>,
}

impl Touched {
    /// `WHERE` clause on a `service` column, or `None` when nothing is
    /// touched.
    fn filter(&self) -> Option<String> {
        if self.all {
            Some(String::new())
        } else if self.services.is_empty() {
            None
        } else {
            let codes: Vec<String> = self.services.iter().map(i64::to_string).collect();
            Some(format!(" WHERE service IN ({})", codes.join(",")))
        }
    }
}

/// Brings the whole index up to date: one write transaction per stale
/// pair, so a writer waiting on the lock never waits on more than one
/// pair's rebuild, then one that resolves the title keys of every service
/// the pairs touched and records the digest of the pairs. A reader never
/// takes the steps in between for a fresh index: until that last commit
/// the digest differs and [`is_fresh`] says no. Idempotent: with nothing
/// stale it only reads.
///
/// The index is derived data, so it gives way: between two of its
/// transactions a writer waiting for the lock (a restore, an import, a
/// favourite) goes first ([`crate::db::hand_over`]). SQLite's lock has no
/// queue, and without that pause a rebuild of many pairs would keep it from
/// waiters for the whole run.
pub fn refresh(conn: &mut Connection) -> CoreResult<RefreshReport> {
    let plan = plan(conn)?;
    let mut report = RefreshReport::default();
    if plan.is_empty() {
        return Ok(report);
    }
    let mut touched = Touched {
        all: plan.resolve,
        ..Touched::default()
    };
    // The pairs as this run last left them. A source removed between two of
    // its transactions takes its copies along but not their titles, and may
    // have fed services no pair here touches.
    let mut seen = stored_digest(conn)?;
    let _handing = crate::db::handing_over();
    let mut began = None;
    for (source, ct, action) in &plan.pairs {
        let tx = begin(conn, &mut began)?;
        touched.all |= seen != Some(pairs_digest(&tx)?);
        // The catalog may have moved since the check: read the facts again
        // under the write lock, so the state row matches the rows written.
        let Some(facts) = pair_facts(&tx, source, *ct)? else {
            // The source went meanwhile; its cascade removed the rows.
            touched.all = true;
            continue;
        };
        // Locks decide no title key and no preferred copy, and [`relock`]
        // writes every flag that flips, so on resolved keys the pass would
        // read and rewrite whole services to the same rows. Keys another pair
        // left unresolved, in this run or an interrupted one, get the pass.
        if *action == Action::Relock && keys_resolved(&tx)? {
            relock(&tx, source, *ct)?;
            tx.commit()?;
            continue;
        }
        // The services the pair fed before and feeds after.
        touched.services.extend(pair_services(&tx, source, *ct)?);
        match action {
            Action::Rebuild => {
                report.titles += rebuild_pair(&tx, source, *ct, &facts)?;
                report.rebuilt += 1;
            }
            Action::Reposition => {
                reposition(&tx, source, *ct, &facts)?;
                report.repositioned += 1;
            }
            Action::Relock => {
                relock(&tx, source, *ct)?;
            }
        }
        touched.services.extend(pair_services(&tx, source, *ct)?);
        seen = Some(pairs_digest(&tx)?);
        tx.commit()?;
    }
    let tx = begin(conn, &mut began)?;
    let digest = pairs_digest(&tx)?;
    touched.all |= seen != Some(digest);
    report.years_resolved = resolve_keys(&tx, &touched)?;
    tx.execute(
        "INSERT INTO service_index_meta (id, pairs) VALUES (1, ?1)
         ON CONFLICT (id) DO UPDATE SET pairs = excluded.pairs",
        [digest],
    )?;
    // Rows of the first layout, left by a build before version 3.
    tx.execute("DELETE FROM service_titles", [])?;
    tx.commit()?;
    Ok(report)
}

/// Starts the next write transaction of a [`refresh`], first letting a
/// waiting writer take the lock when the previous one began at `began`.
fn begin<'c>(
    conn: &'c mut Connection,
    began: &mut Option<std::time::Instant>,
) -> rusqlite::Result<Transaction<'c>> {
    if let Some(t) = *began {
        crate::db::hand_over(t);
    }
    *began = Some(std::time::Instant::now());
    conn.transaction_with_behavior(TransactionBehavior::Immediate)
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

/// Codes of the services a pair's indexed groups feed.
fn pair_services(conn: &Connection, source_id: &str, ct: ContentType) -> CoreResult<Vec<i64>> {
    let mut stmt = conn.prepare_cached(
        "SELECT DISTINCT service FROM service_groups WHERE source_id = ?1 AND content_type = ?2",
    )?;
    let rows = stmt.query_map(params![source_id, ct.as_str()], |r| r.get::<_, String>(0))?;
    let mut out = Vec::new();
    for name in rows {
        if let Some(s) = ServiceId::parse(&name?) {
            out.push(i64::from(s.index()));
        }
    }
    Ok(out)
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

/// A year in the range a key year may take, else 0 (none).
fn year_or_zero(y: Option<i64>) -> i64 {
    y.filter(|y| (1..=9999).contains(y)).unwrap_or(0)
}

/// Rewrites the groups and copy rows of one pair. Each copy's title key
/// is its base and the year it has on its own until [`resolve_keys`] runs.
/// Returns the copy rows written.
fn rebuild_pair(
    tx: &Transaction<'_>,
    source_id: &str,
    ct: ContentType,
    facts: &Facts,
) -> CoreResult<usize> {
    tx.prepare_cached(
        "DELETE FROM service_copies WHERE gid IN (SELECT gid FROM service_groups WHERE source_id = ?1 AND content_type = ?2)",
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
    let locked_ids = write_locks(tx, source_id, ct)?;
    let mut titles = 0;
    let mut insert_group = tx.prepare_cached(
        "INSERT INTO service_groups (source_id, content_type, category_id, service, facets, lang) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
    )?;
    let mut items = tx.prepare_cached(
        "SELECT item_id, title, year, rating, added, backdrop_url
         FROM items WHERE source_id = ?1 AND content_type = ?2 AND category_id = ?3
         ORDER BY position",
    )?;
    // The key starts as the base and the year resolution would give a copy
    // on its own (its title's year, else its provider's), and each copy as
    // its own preferred copy, so the pass that follows rewrites only the
    // copies other copies change.
    let mut insert_copy = tx.prepare_cached(
        "INSERT OR IGNORE INTO service_copies (service, kind, fkey, ryear, rank, gid, item_id, base, tag, year, pyear, added, rating, non_english, backdrop,
                                               locked, best, best_gid, best_item_id, best_non_english, best_locked)
         VALUES (?1, ?2, ?3, CASE WHEN ?4 <> 0 THEN ?4 ELSE ?9 END, ?5, ?6, ?7, ?3, ?8, ?4, ?9, ?10, ?11, ?12, ?13,
                 ?14, 1, ?6, ?7, ?12, ?14)",
    )?;
    for (category_id, name, position) in &categories {
        let Some(m) = match_group(name) else {
            continue;
        };
        if ct == ContentType::Live && (m.brand_only || m.linear_channel) {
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
        // The item's place in its group, not its stored position: a refresh
        // may leave large gaps between those (`catalog::diff`), and the rank
        // has 24 bits for it.
        let mut place = 0i64;
        while let Some(r) = rows.next()? {
            let item_id: String = r.get(0)?;
            let title: String = r.get(1)?;
            // The stored base, year and verdict were written by the rules
            // of the import that stored the row; the current rules read
            // the raw title, so nothing waits for a re-import.
            let named = title_name(&title);
            let (base, tag) = if named.key.is_empty() {
                // No letters to match on: keep the copy as a title of its own.
                (format!("{TAG_SEPARATOR}{item_id}"), None)
            } else {
                (named.key, named.tag)
            };
            // The key's year is the title's own; the provider's metadata
            // year only breaks ties when the copies' titles say nothing
            // ([`key_years`]).
            let year = year_or_zero(named.year);
            let pyear = year_or_zero(r.get::<_, Option<i64>>(2)?);
            let backdrop = r
                .get_ref(5)?
                .as_str_or_null()
                .ok()
                .flatten()
                .is_some_and(|b| !b.trim().is_empty());
            // `language::is_non_english(title, Some(name))`, with its
            // category half read once per group.
            let non_english = language::combine(language::title_verdict(&title), category);
            let rank = rank(m.lang, m.facets, facts.source_position, *position, place);
            place += 1;
            let locked = locked_ids.contains(&item_id);
            titles += insert_copy.execute(params![
                i64::from(m.service.index()),
                kind,
                base,
                year,
                rank,
                gid,
                item_id,
                tag,
                pyear,
                r.get::<_, Option<String>>(4)?,
                r.get::<_, Option<f64>>(3)?,
                non_english,
                backdrop,
                locked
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
        "UPDATE service_copies SET rank = (rank & ?3) | ?4
         WHERE gid IN (SELECT gid FROM service_groups WHERE source_id = ?1 AND content_type = ?2)",
    )?
    .execute(params![source_id, ct.as_str(), mask, bits])?;
    write_state(tx, source_id, ct, facts)?;
    Ok(())
}

/// The item ids the parental item locks of a pair name, after recording
/// their hash as what the pair's copies are flagged from.
fn write_locks(
    tx: &Transaction<'_>,
    source_id: &str,
    ct: ContentType,
) -> CoreResult<HashSet<String>> {
    let ids: Vec<String> = {
        let mut stmt = tx.prepare_cached(
            "SELECT target_id FROM parental_locks WHERE source_id = ?1 AND content_type = ?2 AND kind = 'item' ORDER BY target_id",
        )?;
        let rows = stmt.query_map(params![source_id, ct.as_str()], |r| r.get(0))?;
        rows.collect::<Result<_, _>>()?
    };
    if kind_code(ct).is_some() {
        tx.prepare_cached(
            "INSERT INTO service_index_locks (source_id, content_type, locks) VALUES (?1, ?2, ?3)
             ON CONFLICT (source_id, content_type) DO UPDATE SET locks = excluded.locks",
        )?
        .execute(params![
            source_id,
            ct.as_str(),
            locks_hash(ids.iter().map(String::as_str))
        ])?;
    }
    Ok(ids.into_iter().collect())
}

/// Flags the copies of one pair after its parental item locks changed:
/// only copies whose flag flips are written, with the title row and the
/// other copies of a title whose preferred copy flipped. [`refresh`] relies on
/// it alone when the title keys are resolved: every column that repeats a
/// lock must be written here.
fn relock(tx: &Transaction<'_>, source_id: &str, ct: ContentType) -> CoreResult<()> {
    write_locks(tx, source_id, ct)?;
    let flipped: Vec<(i64, i64, String, i64, i64, bool)> = {
        let mut stmt = tx.prepare_cached(
            "UPDATE service_copies SET locked = 1 - locked
             WHERE gid IN (SELECT gid FROM service_groups WHERE source_id = ?1 AND content_type = ?2)
               AND locked <> (item_id IN (SELECT target_id FROM parental_locks
                                          WHERE source_id = ?1 AND content_type = ?2 AND kind = 'item'))
             RETURNING service, kind, fkey, ryear, locked, best",
        )?;
        let rows = stmt.query_map(params![source_id, ct.as_str()], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get::<_, i64>(5)? != 0,
            ))
        })?;
        rows.collect::<Result<_, _>>()?
    };
    let mut title = tx.prepare_cached(
        "UPDATE service_keys SET locked = ?5 WHERE service = ?1 AND kind = ?2 AND fkey = ?3 AND ryear = ?4",
    )?;
    let mut copies = tx.prepare_cached(
        "UPDATE service_copies SET best_locked = ?5 WHERE service = ?1 AND kind = ?2 AND fkey = ?3 AND ryear = ?4",
    )?;
    for (service, kind, fkey, ryear, locked, _) in flipped.iter().filter(|f| f.5) {
        title.execute(params![service, kind, fkey, ryear, locked])?;
        copies.execute(params![service, kind, fkey, ryear, locked])?;
    }
    Ok(())
}

/// One copy as the resolution pass reads it: its primary key, the parts its
/// title key is made from, and its preferred-copy fields.
#[derive(Debug)]
struct CopyKey {
    service: i64,
    kind: i64,
    fkey: String,
    ryear: i64,
    rank: i64,
    gid: i64,
    item_id: String,
    base: String,
    tag: Option<String>,
    year: i64,
    pyear: i64,
    non_english: i64,
    locked: i64,
    best: Best,
}

/// The preferred copy of a copy's title, as a copy stores it.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Best {
    /// This copy is the preferred one.
    own: bool,
    gid: i64,
    item_id: String,
    non_english: i64,
    locked: i64,
}

/// Where the resolution pass puts a copy.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Resolved {
    fkey: String,
    ryear: i64,
    best: Best,
}

/// A copy whose stored key or preferred copy changes.
type KeyChange = (CopyKey, Resolved);

/// Resolves the title key of every copy of the touched services and which
/// copy each title prefers, then rewrites their `service_keys` rows.
/// Returns the copies whose title key moved.
fn resolve_keys(tx: &Transaction<'_>, touched: &Touched) -> CoreResult<usize> {
    let Some(filter) = touched.filter() else {
        return Ok(0);
    };
    let mut changes: Vec<KeyChange> = Vec::new();
    {
        // Key order keeps every copy of one base together: a tagged key is
        // its base followed by TAG_SEPARATOR, which sorts before any
        // character a base holds.
        let mut stmt = tx.prepare(&format!(
            "SELECT service, kind, fkey, ryear, rank, gid, item_id, base, tag, year, pyear, non_english, locked,
                    best, best_gid, best_item_id, best_non_english, best_locked
             FROM service_copies{filter} ORDER BY service, kind, fkey, ryear, rank, gid, item_id"
        ))?;
        let mut rows = stmt.query([])?;
        let mut group: Vec<CopyKey> = Vec::new();
        while let Some(r) = rows.next()? {
            let copy = CopyKey {
                service: r.get(0)?,
                kind: r.get(1)?,
                fkey: r.get(2)?,
                ryear: r.get(3)?,
                rank: r.get(4)?,
                gid: r.get(5)?,
                item_id: r.get(6)?,
                base: r.get(7)?,
                tag: r.get(8)?,
                year: r.get(9)?,
                pyear: r.get(10)?,
                non_english: r.get(11)?,
                locked: r.get(12)?,
                best: Best {
                    own: r.get::<_, i64>(13)? != 0,
                    gid: r.get(14)?,
                    item_id: r.get(15)?,
                    non_english: r.get(16)?,
                    locked: r.get(17)?,
                },
            };
            let new_group = group.first().is_some_and(|g| {
                g.service != copy.service || g.kind != copy.kind || g.base != copy.base
            });
            if new_group {
                resolve_base(std::mem::take(&mut group), &mut changes);
            }
            group.push(copy);
        }
        resolve_base(group, &mut changes);
    }
    let mut update = tx.prepare_cached(
        "UPDATE service_copies SET fkey = ?8, ryear = ?9, best = ?10, best_gid = ?11, best_item_id = ?12, best_non_english = ?13,
                best_locked = ?14
         WHERE service = ?1 AND kind = ?2 AND fkey = ?3 AND ryear = ?4 AND rank = ?5 AND gid = ?6 AND item_id = ?7",
    )?;
    let mut moved = 0;
    for (c, to) in &changes {
        moved += usize::from(c.fkey != to.fkey || c.ryear != to.ryear);
        update.execute(params![
            c.service,
            c.kind,
            c.fkey,
            c.ryear,
            c.rank,
            c.gid,
            c.item_id,
            to.fkey,
            to.ryear,
            to.best.own,
            to.best.gid,
            to.best.item_id,
            to.best.non_english,
            to.best.locked
        ])?;
    }
    tx.execute(&format!("DELETE FROM service_keys{filter}"), [])?;
    // SQLite takes the bare columns from the row min() picked: the first
    // copy in key order, the one resolve_base marks as preferred.
    tx.execute(
        &format!(
            "INSERT INTO service_keys (service, kind, fkey, ryear, rank, gid, item_id, added, rating, non_english, backdrop, locked, copies, has_added, has_year)
             SELECT service, kind, fkey, ryear, min(rank), gid, item_id, added, rating, non_english, backdrop, locked, count(*), added IS NOT NULL, ryear <> 0
             FROM service_copies{filter} GROUP BY service, kind, fkey, ryear"
        ),
        [],
    )?;
    Ok(moved)
}

/// Resolves the title keys of the copies of one base (one service, kind
/// and folded name), and the preferred copy of each resulting title.
///
/// Origin tags: when the copies carry two or more different tags, each
/// tagged copy keys on its base and tag, so national versions stay apart,
/// and an untagged copy joins the tagged copies of its own year when they
/// all carry one tag; otherwise it stays on the base. With at most one tag
/// every copy keys on the base, so a tagged copy meets an untagged one.
/// Years are then resolved per key ([`key_years`]). A title prefers its
/// first copy in key order: the lowest rank, then group and item id.
fn resolve_base(group: Vec<CopyKey>, changes: &mut Vec<KeyChange>) {
    if group.is_empty() {
        return;
    }
    let tags: BTreeSet<&str> = group.iter().filter_map(|c| c.tag.as_deref()).collect();
    let fkeys: Vec<String> = group
        .iter()
        .map(|c| {
            if tags.len() < 2 {
                return c.base.clone();
            }
            let tag = c.tag.clone().or_else(|| {
                let same_year: BTreeSet<&str> = group
                    .iter()
                    .filter(|o| c.year != 0 && o.year == c.year)
                    .filter_map(|o| o.tag.as_deref())
                    .collect();
                (same_year.len() == 1)
                    .then(|| same_year.first().map(|t| t.to_string()))
                    .flatten()
            });
            match tag {
                Some(t) => format!("{}{TAG_SEPARATOR}{t}", c.base),
                None => c.base.clone(),
            }
        })
        .collect();
    let mut by_key: BTreeMap<&str, Vec<usize>> = BTreeMap::new();
    for (i, k) in fkeys.iter().enumerate() {
        by_key.entry(k.as_str()).or_default().push(i);
    }
    let mut ryears = vec![0; group.len()];
    for members in by_key.values() {
        let years: Vec<(i64, i64)> = members
            .iter()
            .map(|&i| (group[i].year, group[i].pyear))
            .collect();
        for (&i, y) in members.iter().zip(key_years(&years)) {
            ryears[i] = y;
        }
    }
    // The preferred copy of each title (final key and year).
    let mut preferred: BTreeMap<(&str, i64), usize> = BTreeMap::new();
    for (i, c) in group.iter().enumerate() {
        let slot = preferred.entry((fkeys[i].as_str(), ryears[i])).or_insert(i);
        let p = &group[*slot];
        if (c.rank, c.gid, c.item_id.as_str()) < (p.rank, p.gid, p.item_id.as_str()) {
            *slot = i;
        }
    }
    let bests: Vec<Best> = (0..group.len())
        .map(|i| {
            let p = preferred[&(fkeys[i].as_str(), ryears[i])];
            let c = &group[p];
            Best {
                own: p == i,
                gid: c.gid,
                item_id: c.item_id.clone(),
                non_english: c.non_english,
                locked: c.locked,
            }
        })
        .collect();
    drop(preferred);
    drop(by_key);
    for (((copy, fkey), ryear), best) in group.into_iter().zip(fkeys).zip(ryears).zip(bests) {
        let to = Resolved { fkey, ryear, best };
        if copy.fkey != to.fkey || copy.ryear != to.ryear || copy.best != to.best {
            changes.push((copy, to));
        }
    }
}

/// The key year of each copy of one title key, from `(title year,
/// provider year)` pairs (0 for none).
///
/// A copy whose title carries a year keys on it. A copy whose title does
/// not takes the one year the others' titles carry. When they carry
/// several, its provider year breaks the tie (within a year, since
/// providers often differ by one); without a match it keeps no year. When
/// no title carries a year, provider years decide: years one apart or
/// closer are one title (the earliest year names it), years further apart
/// are different titles (remakes), and a copy without a provider year
/// joins them only when they are one.
pub fn key_years(copies: &[(i64, i64)]) -> Vec<i64> {
    let titled: BTreeSet<i64> = copies.iter().map(|c| c.0).filter(|y| *y != 0).collect();
    let clusters: Vec<(i64, i64)> = if titled.is_empty() {
        let provider: BTreeSet<i64> = copies.iter().map(|c| c.1).filter(|y| *y != 0).collect();
        let mut out: Vec<(i64, i64)> = Vec::new();
        for y in provider {
            match out.last_mut() {
                Some(last) if y - last.1 <= 1 => last.1 = y,
                _ => out.push((y, y)),
            }
        }
        out
    } else {
        Vec::new()
    };
    copies
        .iter()
        .map(|&(year, pyear)| {
            if year != 0 {
                return year;
            }
            if titled.len() == 1 {
                return titled.first().copied().unwrap_or(0);
            }
            if !titled.is_empty() {
                let near: Vec<i64> = titled
                    .iter()
                    .copied()
                    .filter(|y| pyear != 0 && (y - pyear).abs() <= 1)
                    .collect();
                return if near.len() == 1 { near[0] } else { 0 };
            }
            if pyear != 0 {
                clusters
                    .iter()
                    .find(|(lo, hi)| (*lo..=*hi).contains(&pyear))
                    .map_or(pyear, |c| c.0)
            } else if clusters.len() == 1 {
                clusters[0].0
            } else {
                0
            }
        })
        .collect()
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
        // Short capital titles in the "Title - Year" shape keep their names.
        for raw in ["ZORB - 2021", "QUAX - 2021", "WELM - 2021"] {
            let (key, display, year) = name(raw);
            assert_eq!(display, raw[..4], "{raw:?}");
            assert_eq!(key, raw[..4].to_lowercase(), "{raw:?}");
            assert_eq!(year, Some(2021), "{raw:?}");
        }
    }

    #[test]
    fn only_one_trailing_two_letter_origin_tag_goes() {
        // One tag: the last.
        assert_eq!(
            title_name("Harbor Lights (UK) (US)").display,
            "Harbor Lights (UK)"
        );
        assert_eq!(
            title_name("Harbor Lights (UK) (US)").tag.as_deref(),
            Some("US")
        );
        // Not two letters, not in capitals, not at the end, or not a
        // country: part of the title.
        for raw in [
            "Harbor Lights (USA)",
            "Harbor Lights (us)",
            "Harbor Lights (US) Returns",
            "Harbor Lights (II)",
            "Harbor Lights (TV)",
            "Harbor Lights (OV)",
        ] {
            let n = title_name(raw);
            assert_eq!(n.display, raw, "{raw:?}");
            assert_eq!(n.tag, None, "{raw:?}");
        }
        assert_ne!(
            title_name("Rocky Shore (II)").key,
            title_name("Rocky Shore").key
        );
        // A title that is only a tag keeps it.
        assert_eq!(title_name("(US)").display, "(US)");
    }

    #[test]
    fn key_years_follow_the_titles_and_break_ties_on_provider_years() {
        // A titled copy keys on its title's year, whatever the provider says.
        assert_eq!(key_years(&[(2019, 2020)]), [2019]);
        // A copy without one takes the only year the others' titles carry.
        assert_eq!(key_years(&[(2019, 2020), (0, 2020)]), [2019, 2019]);
        assert_eq!(key_years(&[(2019, 0), (0, 1985)]), [2019, 2019]);
        // Several title years: the provider year picks one, within a year.
        assert_eq!(
            key_years(&[(2005, 0), (2019, 0), (0, 2018)]),
            [2005, 2019, 2019]
        );
        assert_eq!(
            key_years(&[(2005, 0), (2019, 0), (0, 2012)]),
            [2005, 2019, 0]
        );
        assert_eq!(key_years(&[(2005, 0), (2019, 0), (0, 0)]), [2005, 2019, 0]);
        // No title year: provider years a year apart are one title...
        assert_eq!(key_years(&[(0, 2018), (0, 2019)]), [2018, 2018]);
        assert_eq!(
            key_years(&[(0, 2018), (0, 2019), (0, 0)]),
            [2018, 2018, 2018]
        );
        // ...further apart they are remakes, and a copy with no year at all
        // cannot tell which it is.
        assert_eq!(key_years(&[(0, 1990), (0, 2017)]), [1990, 2017]);
        assert_eq!(key_years(&[(0, 1990), (0, 2017), (0, 0)]), [1990, 2017, 0]);
        assert_eq!(key_years(&[(0, 0), (0, 0)]), [0, 0]);
    }

    fn copy(item: &str, base: &str, tag: Option<&str>, year: i64, pyear: i64) -> CopyKey {
        CopyKey {
            service: 0,
            kind: 0,
            fkey: base.into(),
            ryear: year,
            rank: 0,
            gid: 1,
            item_id: item.into(),
            base: base.into(),
            tag: tag.map(Into::into),
            year,
            pyear,
            non_english: 0,
            locked: 0,
            best: Best {
                own: true,
                gid: 1,
                item_id: item.into(),
                non_english: 0,
                locked: 0,
            },
        }
    }

    /// The resolved (fkey, ryear) of each copy, in the order given.
    fn resolved(group: Vec<CopyKey>) -> Vec<(String, String, i64)> {
        let before: Vec<(String, String, i64)> = group
            .iter()
            .map(|c| (c.item_id.clone(), c.fkey.clone(), c.ryear))
            .collect();
        let mut changes = Vec::new();
        resolve_base(group, &mut changes);
        before
            .into_iter()
            .map(|(item, fkey, ryear)| {
                changes
                    .iter()
                    .find(|(c, _)| c.item_id == item)
                    .map_or((item.clone(), fkey, ryear), |(_, to)| {
                        (item.clone(), to.fkey.clone(), to.ryear)
                    })
            })
            .collect()
    }

    #[test]
    fn different_origin_tags_keep_copies_apart() {
        let us = format!("quillon bay{TAG_SEPARATOR}US");
        let uk = format!("quillon bay{TAG_SEPARATOR}UK");
        // A yearless US copy and a dated UK one: two titles, and the US one
        // does not take the UK year.
        assert_eq!(
            resolved(vec![
                copy("a", "quillon bay", Some("US"), 0, 0),
                copy("b", "quillon bay", Some("UK"), 2019, 0),
            ]),
            [("a".into(), us.clone(), 0), ("b".into(), uk.clone(), 2019)]
        );
        // An untagged copy joins the tag of its own year, or stays apart.
        assert_eq!(
            resolved(vec![
                copy("a", "quillon bay", Some("US"), 2019, 0),
                copy("b", "quillon bay", Some("UK"), 2005, 0),
                copy("c", "quillon bay", None, 2019, 0),
                copy("d", "quillon bay", None, 0, 0),
            ]),
            [
                ("a".into(), us.clone(), 2019),
                ("b".into(), uk, 2005),
                ("c".into(), us, 2019),
                ("d".into(), "quillon bay".into(), 0),
            ]
        );
        // One tag among the copies: tagged and untagged copies are one title.
        assert_eq!(
            resolved(vec![
                copy("a", "quillon bay", Some("US"), 2019, 0),
                copy("b", "quillon bay", None, 0, 0),
            ]),
            [
                ("a".into(), "quillon bay".into(), 2019),
                ("b".into(), "quillon bay".into(), 2019)
            ]
        );
    }

    #[test]
    fn a_split_key_shows_its_tag() {
        let fkey = format!("quillon bay{TAG_SEPARATOR}US");
        assert_eq!(key_tag(&fkey), Some("US"));
        assert_eq!(key_tag("quillon bay"), None);
        // The key of a copy with no letters to match on is not a tag.
        assert_eq!(key_tag(&format!("{TAG_SEPARATOR}item7")), None);
        assert_eq!(
            shown_name("NF - Quillon Bay (2019) (US)", &fkey),
            "Quillon Bay (US)"
        );
        assert_eq!(
            shown_name("NF - Quillon Bay (2019) (US)", "quillon bay"),
            "Quillon Bay"
        );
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
