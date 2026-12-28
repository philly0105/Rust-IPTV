//! A refresh that writes only what changed.
//!
//! [`CatalogWriter`] rewrites every row of a source inside one write
//! transaction, which on a large playlist makes every other write (a
//! favourite, a hidden category) wait for seconds although one entry differs.
//! [`CatalogDiff`] reads the stored rows and takes the new ones without the
//! write lock, and [`CatalogPatch`] then writes the difference under it.
//!
//! The rewrite stays the reference: every reader gets the same answer after
//! either, and whatever this module is not sure of ends in a rewrite
//! ([`Outcome::Rewrite`]): a first import, a stored catalog that moved since
//! it was read, too many changes, no room between two positions. A patch is
//! also checked against the new list before its commit, and rolled back in
//! favour of a rewrite when it does not match ([`CatalogPatch::apply`]).
//!
//! **Positions.** Readers only sort by them, so a patch leaves gaps where
//! rows went and puts new rows into gaps. A first import numbers its rows
//! 0, 1, 2, ... and has none: the first refresh that puts a row in the middle
//! of such a list rewrites it with [`Spacing`] between the rows. The rows
//! kept in place are a longest increasing run of the stored positions, so one
//! channel moved from the end of a list to its top is one write.

use super::*;
use rusqlite::types::Value;
use std::collections::hash_map::RandomState;
use std::hash::{BuildHasher, BuildHasherDefault, Hasher};
use tokio_util::sync::CancellationToken;

/// A refresh is written as a patch while at most one stored row in this many
/// changed; past it a rewrite is no slower.
const CHANGED_SHARE: usize = 10;
/// Changes a patch may always hold, whatever the size of the catalog.
const MIN_CHANGES: usize = 500;

/// Rows [`is_another_list`] looks up.
pub(crate) const SAMPLE: usize = 500;

/// The columns of `items` that are not in [`VALUE_COLUMNS`].
const KEY_COLUMNS: [&str; 4] = ["source_id", "content_type", "item_id", "position"];

/// Highest position stored; the in-memory search index keeps them as `u32`.
const MAX_POSITION: i64 = u32::MAX as i64;

/// How far apart a rewrite puts the positions of neighbouring rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) struct Spacing(i64);

impl Spacing {
    /// The importer's own positions.
    pub(crate) const DENSE: Self = Self(1);
    /// Enough for years of refreshes that add rows at one place, since a gap
    /// that fills up takes in its neighbours; and a million rows stay within
    /// the 24 bits that app versions before this one have for a position in
    /// the service index.
    const WIDEST: i64 = 16;

    /// Room between `rows` rows, in the lower half of the range, so that
    /// years of appended rows fit above them.
    fn for_rows(rows: i64) -> Self {
        Self((MAX_POSITION / 2 / (rows + 1).max(1)).clamp(1, Self::WIDEST))
    }

    /// The spacing a rewrite of `types` keeps: rows that were stored apart
    /// stay apart.
    pub(crate) fn stored(
        conn: &Connection,
        source_id: &str,
        types: &[ContentType],
    ) -> CoreResult<Self> {
        let (mut rows, mut last) = (0i64, 0i64);
        for ct in types {
            let (n, max): (i64, Option<i64>) = conn
                .prepare_cached(
                    "SELECT (SELECT count(*) FROM items WHERE source_id = ?1 AND content_type = ?2),
                            (SELECT max(position) FROM items WHERE source_id = ?1 AND content_type = ?2)",
                )?
                .query_row(params![source_id, ct.as_str()], |r| {
                    Ok((r.get(0)?, r.get(1)?))
                })?;
            rows += n;
            last = last.max(max.unwrap_or(0));
        }
        // Positions the importer skips (duplicates, unreadable entries)
        // leave small gaps in a list that was never spaced.
        Ok(if rows > 0 && last / rows >= Self::WIDEST / 2 {
            Self::for_rows(rows)
        } else {
            Self::DENSE
        })
    }

    /// The stored position of the row the importer numbered `position`.
    /// Strictly increasing for any list; the rows of one that outgrew the
    /// spacing follow each other closely past the middle of the range.
    pub(crate) fn position(self, position: i64) -> i64 {
        if self == Self::DENSE {
            return position;
        }
        let n = position.max(0) + 1;
        let spaced = MAX_POSITION / 2 / self.0;
        n.min(spaced) * self.0 + (n - spaced).max(0)
    }
}

/// 128 bits of a row or an item id, under keys drawn for this comparison:
/// two different rows agree once in 2^128, and a provider cannot aim for it.
type Digest = [u64; 2];

/// The digests are uniform already.
#[derive(Default)]
struct DigestHasher(u64);

impl Hasher for DigestHasher {
    fn finish(&self) -> u64 {
        self.0
    }
    fn write(&mut self, bytes: &[u8]) {
        for b in bytes {
            self.0 = self.0.rotate_left(8) ^ u64::from(*b);
        }
    }
}

struct Digester {
    keys: [RandomState; 2],
    buf: Vec<u8>,
}

impl Digester {
    fn new() -> Self {
        Self {
            keys: [RandomState::new(), RandomState::new()],
            buf: Vec::new(),
        }
    }

    fn sum(&self) -> Digest {
        [&self.keys[0], &self.keys[1]].map(|k| k.hash_one(&self.buf))
    }

    fn id(&mut self, ct: ContentType, id: &[u8]) -> Digest {
        self.buf.clear();
        self.buf.push(ct as u8);
        self.buf.extend_from_slice(id);
        self.sum()
    }

    /// Every value but the channel number, which is compared on its own.
    /// Each is written with its type and length, so no two rows spell the
    /// same bytes.
    fn row<'a>(&mut self, values: impl Iterator<Item = ValueRef<'a>>) -> Digest {
        self.buf.clear();
        for (i, v) in values.enumerate() {
            if i == NUMBER {
                continue;
            }
            match v {
                ValueRef::Null => self.buf.push(0),
                ValueRef::Integer(n) => {
                    self.buf.push(1);
                    self.buf.extend_from_slice(&n.to_le_bytes());
                }
                ValueRef::Real(f) => {
                    self.buf.push(2);
                    self.buf.extend_from_slice(&f.to_bits().to_le_bytes());
                }
                ValueRef::Text(t) => self.bytes(3, t),
                ValueRef::Blob(b) => self.bytes(4, b),
            }
        }
        self.sum()
    }

    fn bytes(&mut self, kind: u8, bytes: &[u8]) {
        self.buf.push(kind);
        self.buf
            .extend_from_slice(&(bytes.len() as u64).to_le_bytes());
        self.buf.extend_from_slice(bytes);
    }
}

/// One stored row, without its texts.
struct OldRow {
    rowid: i64,
    content_type: ContentType,
    digest: Digest,
    number: Option<i64>,
    position: i64,
    /// The importer's position of the row in the new list.
    seen_at: Option<i64>,
}

/// A stored row whose content changed.
pub(crate) struct ChangedRow {
    pub(super) rowid: i64,
    pub(crate) content_type: ContentType,
    pub(super) values: Vec<Value>,
}

/// A row the catalog does not have yet.
pub(crate) struct AddedRow {
    pub(crate) content_type: ContentType,
    pub(crate) item_id: String,
    pub(super) position: i64,
    pub(super) values: Vec<Value>,
}

/// The texts an M3U item's identity is made of.
pub(crate) struct Naming<'a> {
    pub epg_channel_id: Option<&'a str>,
    pub title: &'a str,
    pub category_id: &'a str,
}

fn naming(values: &[Value]) -> Naming<'_> {
    let text = |column: &str| {
        let i = VALUE_COLUMNS.iter().position(|c| *c == column)?;
        match values.get(i)? {
            Value::Text(t) => Some(t.as_str()),
            _ => None,
        }
    };
    Naming {
        epg_channel_id: text("epg_channel_id"),
        title: text("title").unwrap_or_default(),
        category_id: text("category_id").unwrap_or_default(),
    }
}

impl ChangedRow {
    pub(crate) fn naming(&self) -> Naming<'_> {
        naming(&self.values)
    }
}

impl AddedRow {
    pub(crate) fn naming(&self) -> Naming<'_> {
        naming(&self.values)
    }
}

fn owned(v: ValueRef<'_>) -> Value {
    match v {
        ValueRef::Null => Value::Null,
        ValueRef::Integer(n) => Value::Integer(n),
        ValueRef::Real(f) => Value::Real(f),
        // Only made from the importer's strings.
        ValueRef::Text(t) => Value::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Blob(b.to_vec()),
    }
}

/// What became of a row given to [`CatalogDiff::offer`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Offered {
    Row,
    /// An earlier row has its id: skipped, as the rewrite does.
    Duplicate,
    /// Too much changed; the caller rewrites the catalog.
    TooMany,
}

/// The result of a comparison.
pub(crate) enum Outcome {
    Patch(Box<CatalogPatch>),
    /// Rewrite the catalog: with its rows this far apart when only the lack
    /// of room between them was in the way, else as they were
    /// ([`Spacing::stored`]).
    Rewrite(Option<Spacing>),
}

/// The new rows of a refresh, compared with the stored ones as they come.
pub(crate) struct CatalogDiff {
    source_id: String,
    types: Vec<ContentType>,
    stamps: Vec<Option<i64>>,
    /// Live and radio rows are numbered in one sequence.
    one_channel_list: bool,
    digester: Digester,
    old: Vec<OldRow>,
    by_id: HashMap<Digest, u32, BuildHasherDefault<DigestHasher>>,
    limit: usize,
    declared: HashMap<ContentType, HashMap<String, i64>>,
    undeclared: i64,
    renumbered: Vec<(i64, Option<i64>)>,
    changed: Vec<ChangedRow>,
    added: Vec<AddedRow>,
    added_ids: HashSet<Digest, BuildHasherDefault<DigestHasher>>,
    touched: HashSet<ContentType>,
    seen_categories: HashMap<ContentType, HashSet<String>>,
    counts: HashMap<ContentType, u64>,
}

/// Changes a patch of `rows` stored rows may hold.
fn change_limit(rows: usize) -> usize {
    #[cfg(test)]
    if let Some(limit) = hooks::LIMIT.get() {
        return limit;
    }
    (rows / CHANGED_SHARE).max(MIN_CHANGES)
}

/// The catalog stamps of `types`. Every writer moves them: the catalog
/// writer and a patch in the transaction that wrote the rows, a source
/// removal by deleting them. The two backfills do not: a pending English-only
/// verdict ends in a rewrite ([`CatalogDiff::load`]), and a row whose quality
/// is still to be stored differs from the new one, so it is written anyway.
fn stamps(
    conn: &Connection,
    source_id: &str,
    types: &[ContentType],
) -> CoreResult<Vec<Option<i64>>> {
    let mut stmt = conn.prepare_cached(
        "SELECT stamp FROM guide_catalog_stamp WHERE source_id = ?1 AND content_type = ?2",
    )?;
    types
        .iter()
        .map(|ct| {
            Ok(stmt
                .query_row(params![source_id, ct.as_str()], |r| r.get(0))
                .optional()?)
        })
        .collect()
}

/// True when not one of the first [`SAMPLE`] rows of `rows` (each with its
/// `extra_json`) is stored as it is: the provider changed every URL, name or
/// logo, and reading the whole catalog to find that out would only delay the
/// rewrite. A guess that costs one lookup in the usual case; a wrong one
/// costs a rewrite.
pub(crate) fn is_another_list(
    conn: &Connection,
    source_id: &str,
    rows: impl Iterator<Item = (ItemRow, String)>,
) -> CoreResult<bool> {
    let mut stmt = conn.prepare_cached(
        "SELECT EXISTS(SELECT 1 FROM items WHERE source_id = ?1 AND content_type = ?2 AND item_id = ?3
           AND category_id = ?4 AND title = ?5 AND url IS ?6 AND logo_url IS ?7 AND poster_url IS ?8 AND extra_json = ?9)",
    )?;
    let mut missed = 0;
    for (row, extra) in rows.take(SAMPLE) {
        let stored: bool = stmt.query_row(
            params![
                source_id,
                row.content_type.as_str(),
                row.item_id,
                row.category_id,
                row.title,
                row.url,
                row.logo_url,
                row.poster_url,
                extra
            ],
            |r| r.get(0),
        )?;
        if stored {
            return Ok(false);
        }
        missed += 1;
    }
    Ok(missed == SAMPLE)
}

impl CatalogDiff {
    /// Reads the stored rows of `types`. `None` when there is nothing to
    /// compare with or the stored rows are in doubt. `conn` is in a read
    /// transaction.
    ///
    /// `one_channel_list`: the importer numbers live and radio rows in one
    /// sequence, not each from 0.
    pub(crate) fn load(
        conn: &Connection,
        source_id: &str,
        types: &[ContentType],
        one_channel_list: bool,
        cancel: Option<&CancellationToken>,
    ) -> CoreResult<Option<Self>> {
        #[cfg(test)]
        if hooks::REWRITE.get() {
            return Ok(None);
        }
        // A newer app version may have added a column to the database.
        let columns: usize = conn
            .prepare_cached("SELECT count(*) FROM pragma_table_info('items')")?
            .query_row([], |r| r.get(0))?;
        if columns != KEY_COLUMNS.len() + VALUE_COLUMNS.len() {
            return Ok(None);
        }
        let stamps = stamps(conn, source_id, types)?;
        let (mut total, mut first, mut last) = (0usize, i64::MAX, i64::MIN);
        for (ct, stamp) in types.iter().zip(&stamps) {
            let (n, lo, hi): (i64, Option<i64>, Option<i64>) = conn
                .prepare_cached(
                    "SELECT count(*), min(rowid), max(rowid) FROM items WHERE source_id = ?1 AND content_type = ?2",
                )?
                .query_row(params![source_id, ct.as_str()], |r| {
                    Ok((r.get(0)?, r.get(1)?, r.get(2)?))
                })?;
            let (Some(lo), Some(hi)) = (lo, hi) else {
                continue;
            };
            // Without a stamp a later change could not be told, and the
            // verdict backfill may be about to write a pending type's rows.
            if stamp.is_none() || language::is_pending(conn, source_id, ct.as_str())? {
                return Ok(None);
            }
            total += n as usize;
            (first, last) = (first.min(lo), last.max(hi));
        }
        if total == 0 {
            return Ok(None);
        }
        let mut me = Self {
            source_id: source_id.to_string(),
            types: types.to_vec(),
            stamps,
            one_channel_list,
            digester: Digester::new(),
            old: Vec::with_capacity(total),
            by_id: HashMap::with_capacity_and_hasher(total, Default::default()),
            limit: change_limit(total),
            declared: HashMap::new(),
            undeclared: language::category_verdict(FALLBACK_CATEGORY_NAME),
            renumbered: Vec::new(),
            changed: Vec::new(),
            added: Vec::new(),
            added_ids: HashSet::default(),
            touched: HashSet::new(),
            seen_categories: HashMap::new(),
            counts: HashMap::new(),
        };
        // In rowid order, between the first and the last row of the types:
        // the wide rows are read once each, in the order they are stored.
        let mut stmt = conn.prepare_cached(&format!(
            "SELECT content_type, item_id, rowid, position, {} FROM items NOT INDEXED WHERE rowid BETWEEN ?2 AND ?3 AND source_id = ?1",
            VALUE_COLUMNS.join(", ")
        ))?;
        let names: Vec<(&[u8], ContentType)> =
            types.iter().map(|t| (t.as_str().as_bytes(), *t)).collect();
        let mut rows = stmt.query(params![source_id, first, last])?;
        while let Some(r) = rows.next()? {
            let name = r.get_ref(0)?.as_bytes().map_err(rusqlite::Error::from)?;
            let Some((_, ct)) = names.iter().find(|(n, _)| *n == name) else {
                continue;
            };
            if (me.old.len() as u64).is_multiple_of(WRITE_BATCH) {
                check_cancel(cancel)?;
            }
            let id = r.get_ref(1)?.as_bytes().map_err(rusqlite::Error::from)?;
            let id = me.digester.id(*ct, id);
            let mut values = [ValueRef::Null; VALUE_COLUMNS.len()];
            for (i, v) in values.iter_mut().enumerate() {
                *v = r.get_ref(i + 4)?;
            }
            me.by_id.insert(id, me.old.len() as u32);
            me.old.push(OldRow {
                rowid: r.get(2)?,
                content_type: *ct,
                digest: me.digester.row(values.into_iter()),
                number: r.get(4 + NUMBER)?,
                position: r.get(3)?,
                seen_at: None,
            });
        }
        Ok((me.by_id.len() == total).then_some(me))
    }

    /// Declares categories before their rows; the patch is finished with the
    /// same ones. As in [`CatalogWriter::declare_categories`], the first
    /// category with an id wins.
    pub(crate) fn declare_categories(&mut self, ct: ContentType, categories: &[CategoryRow]) {
        let declared = self.declared.entry(ct).or_default();
        for c in categories {
            if !declared.contains_key(c.category_id.as_str()) {
                declared.insert(
                    c.category_id.clone(),
                    language::category_verdict(stored_category_name(&c.name)),
                );
            }
        }
    }

    /// Compares one new row, with its `extra_json` as [`extra_json`] writes it.
    pub(crate) fn offer(&mut self, item: &ItemRow, extra: &str) -> CoreResult<Offered> {
        let ct = item.content_type;
        if !self.types.contains(&ct) {
            return Err(CoreError::Invalid(format!(
                "catalog comparison for {:?} got a {ct} item",
                self.types
            )));
        }
        let facts = RowFacts::of(item);
        let non_english = if facts.undecided() {
            let category = self
                .declared
                .get(&ct)
                .and_then(|d| d.get(item.category_id.as_str()))
                .copied()
                .unwrap_or(self.undeclared);
            language::combine(facts.verdict, category)
        } else {
            language::title_guess(facts.verdict)
        };
        let values = stored_values(item, extra, &facts, non_english);
        let id = self.digester.id(ct, item.item_id.as_bytes());
        match self.by_id.get(&id).map(|i| &mut self.old[*i as usize]) {
            Some(old) if old.seen_at.is_some() => return Ok(Offered::Duplicate),
            Some(old) => {
                old.seen_at = Some(item.position);
                if old.digest != self.digester.row(values.iter().copied()) {
                    self.changed.push(ChangedRow {
                        rowid: old.rowid,
                        content_type: ct,
                        values: values.map(owned).to_vec(),
                    });
                    self.touched.insert(ct);
                } else if old.number != item.number {
                    self.renumbered.push((old.rowid, item.number));
                    self.touched.insert(ct);
                }
            }
            None => {
                if !self.added_ids.insert(id) {
                    return Ok(Offered::Duplicate);
                }
                self.added.push(AddedRow {
                    content_type: ct,
                    item_id: item.item_id.clone(),
                    position: item.position,
                    values: values.map(owned).to_vec(),
                });
                self.touched.insert(ct);
            }
        }
        if self.changed.len() + self.added.len() > self.limit {
            return Ok(Offered::TooMany);
        }
        let seen = self.seen_categories.entry(ct).or_default();
        if !seen.contains(item.category_id.as_str()) {
            seen.insert(item.category_id.clone());
        }
        *self.counts.entry(ct).or_default() += 1;
        Ok(Offered::Row)
    }

    /// Every row was offered: works out what to write.
    pub(crate) fn finish(mut self) -> Outcome {
        #[cfg(test)]
        if let Some(meanwhile) = hooks::AFTER_COMPARE.take() {
            meanwhile();
        }
        self.by_id = HashMap::default();
        self.added_ids = HashSet::default();
        let mut gone = Vec::new();
        for o in self.old.iter().filter(|o| o.seen_at.is_none()) {
            gone.push(o.rowid);
            self.touched.insert(o.content_type);
        }
        let written = self.changed.len() + self.added.len() + gone.len();
        // An answer without rows is the rewrite's to judge.
        if written > self.limit || self.counts.is_empty() {
            return Outcome::Rewrite(None);
        }
        let mut moved = Vec::new();
        let mut order: HashMap<ContentType, Vec<Placed>> = HashMap::new();
        for sequence in self.sequences() {
            // (importer's position, stored position, index in `old` or `added`)
            let mut rows: Vec<(i64, Option<i64>, usize)> = self
                .old
                .iter()
                .enumerate()
                .filter(|(_, o)| sequence.contains(&o.content_type))
                .filter_map(|(i, o)| Some((o.seen_at?, Some(o.position), i)))
                .collect();
            rows.extend(
                self.added
                    .iter()
                    .enumerate()
                    .filter(|(_, a)| sequence.contains(&a.content_type))
                    .map(|(i, a)| (a.position, None, i)),
            );
            rows.sort_unstable();
            let stored: Vec<Option<i64>> = rows.iter().map(|r| r.1).collect();
            let room = self.limit - written - moved.len();
            let Some(placed) = place(&stored, room) else {
                let rows = self.old.len() + self.added.len();
                return Outcome::Rewrite(Some(Spacing::for_rows(rows as i64)));
            };
            for (at, position) in placed {
                let (_, stored, i) = rows[at];
                if stored.is_some() {
                    moved.push((self.old[i].rowid, position));
                    self.touched.insert(self.old[i].content_type);
                } else {
                    self.added[i].position = position;
                }
            }
            for (_, stored, i) in rows {
                let (ct, row) = match stored {
                    Some(_) => (self.old[i].content_type, Placed::Stored(self.old[i].rowid)),
                    None => (self.added[i].content_type, Placed::Added(i)),
                };
                order.entry(ct).or_default().push(row);
            }
        }
        Outcome::Patch(Box::new(CatalogPatch {
            source_id: self.source_id,
            types: self.types,
            stamps: self.stamps,
            gone,
            renumbered: self.renumbered,
            moved,
            changed: self.changed,
            added: self.added,
            touched: self.touched,
            order,
            seen_categories: self.seen_categories,
            counts: self.counts,
        }))
    }

    /// The content types by the sequence their rows are numbered in. No
    /// reader sorts channels, movies and series together, so an importer
    /// that numbers all of them in one (M3U) needs no more than these.
    fn sequences(&self) -> Vec<Vec<ContentType>> {
        let (channels, titles): (Vec<ContentType>, Vec<ContentType>) =
            self.types.iter().copied().partition(|ct| {
                self.one_channel_list && matches!(ct, ContentType::Live | ContentType::Radio)
            });
        let mut out: Vec<Vec<ContentType>> = titles.into_iter().map(|ct| vec![ct]).collect();
        if !channels.is_empty() {
            out.push(channels);
        }
        out
    }
}

/// Positions for the rows of one list, given the stored position of each row
/// in the new order (`None`: a new row): `(index, position)` of every row
/// that gets one, leaving as many rows as it can where they are. With them
/// the positions strictly increase. `None` when more than `max_moves` stored
/// rows would have to move, or the range is used up.
fn place(stored: &[Option<i64>], max_moves: usize) -> Option<Vec<(usize, i64)>> {
    if stored.iter().all(Option::is_some) && stored.windows(2).all(|w| w[0] < w[1]) {
        return Some(Vec::new());
    }
    let mut kept = longest_increasing(stored);
    let highest = stored.iter().flatten().max().copied().unwrap_or(-1);
    // Rows added at the end keep the distance the list has.
    let step = ((highest + 1) / stored.len().max(1) as i64).clamp(1, Spacing::WIDEST);
    // Rows that take in a neighbour take in enough of them to be this far
    // apart again: further the more there are, so that the next rows at the
    // same place seldom move many (an order-maintenance list).
    let apart = |rows: i64| {
        (step / 2 * i64::from((rows as u64 + 1).ilog2())
            / i64::from((stored.len() as u64 + 1).ilog2()))
        .max(1)
    };
    let mut out = Vec::new();
    let mut moves = 0;
    let (mut i, mut low) = (0, -1i64);
    while i < stored.len() {
        if kept[i] {
            low = stored[i].unwrap_or(low);
            i += 1;
            continue;
        }
        // The rows from `i` up to the next kept one share the gap before it;
        // when it is too small, that row joins them.
        let mut end = i;
        let mut least = 1;
        let gap = loop {
            while end < stored.len() && !kept[end] {
                moves += usize::from(stored[end].is_some());
                end += 1;
            }
            if moves > max_moves {
                return None;
            }
            let Some(high) = stored.get(end).copied().flatten() else {
                break None;
            };
            let rows = (end - i) as i64;
            if high - low > rows * least {
                break Some(high - low);
            }
            kept[end] = false;
            least = apart(rows + 1);
        };
        let rows = (end - i) as i64;
        for (n, at) in (i..end).enumerate() {
            let n = n as i64 + 1;
            let offset = gap.map_or(n * step, |gap| n * gap / (rows + 1));
            out.push((at, low + offset));
        }
        low = out.last().map_or(low, |p| p.1);
        i = end;
    }
    (low <= MAX_POSITION).then_some(out)
}

/// Marks a longest strictly increasing run of the stored positions.
fn longest_increasing(stored: &[Option<i64>]) -> Vec<bool> {
    // `ends[k]`: the row that ends the best run of k + 1 rows so far.
    let mut ends: Vec<usize> = Vec::new();
    let mut before: Vec<Option<usize>> = vec![None; stored.len()];
    let at = |i: usize| stored[i].unwrap_or(i64::MIN);
    for (i, position) in stored.iter().enumerate() {
        let Some(position) = position else { continue };
        let k = ends.partition_point(|e| at(*e) < *position);
        before[i] = k.checked_sub(1).map(|k| ends[k]);
        if k == ends.len() {
            ends.push(i);
        } else {
            ends[k] = i;
        }
    }
    let mut kept = vec![false; stored.len()];
    let mut next = ends.last().copied();
    while let Some(i) = next {
        kept[i] = true;
        next = before[i];
    }
    kept
}

/// A row of the new list.
enum Placed {
    /// Its rowid.
    Stored(i64),
    /// Its index in [`CatalogPatch::added`].
    Added(usize),
}

/// What a refresh changes, for the write transaction. Written by
/// `write_rows` and `finish` beside [`CatalogWriter`], where the other writes
/// to `items` are.
pub(crate) struct CatalogPatch {
    pub(super) source_id: String,
    pub(super) types: Vec<ContentType>,
    stamps: Vec<Option<i64>>,
    /// Rowids of the rows the new list does not have.
    pub(super) gone: Vec<i64>,
    /// `(rowid, number)` of rows that differ in nothing else.
    pub(super) renumbered: Vec<(i64, Option<i64>)>,
    /// `(rowid, position)`.
    pub(super) moved: Vec<(i64, i64)>,
    pub(super) changed: Vec<ChangedRow>,
    pub(super) added: Vec<AddedRow>,
    /// The types with a row to write.
    pub(super) touched: HashSet<ContentType>,
    /// Every row of the new list, in order.
    order: HashMap<ContentType, Vec<Placed>>,
    pub(super) seen_categories: HashMap<ContentType, HashSet<String>>,
    counts: HashMap<ContentType, u64>,
}

impl CatalogPatch {
    /// True while the stored rows are the ones the patch was made from.
    /// `conn` is in the write transaction that applies it.
    pub(crate) fn is_current(&self, conn: &Connection) -> CoreResult<bool> {
        Ok(stamps(conn, &self.source_id, &self.types)? == self.stamps)
    }

    /// Writes the patch and checks the result. `rows_written` runs once the
    /// rows are in, before the categories and counts. False when the stored
    /// result is not the new list: the caller rolls its transaction back and
    /// rewrites the catalog. (A savepoint would keep the lock, but SQLite
    /// holds what it needs to undo one in memory: about 100 MB when a refresh
    /// renumbers 200,000 channels.)
    pub(crate) fn apply(
        &self,
        conn: &Connection,
        cancel: Option<&CancellationToken>,
        categories: &[(ContentType, Vec<CategoryRow>)],
        rows_written: impl FnOnce() -> CoreResult<()>,
    ) -> CoreResult<bool> {
        self.log();
        let done = self.write_rows(conn, cancel).and_then(|added| {
            let Some(added) = added else {
                return Ok(false);
            };
            rows_written()?;
            self.finish(conn, categories)?;
            #[cfg(test)]
            if let Some(spoil) = hooks::BEFORE_CHECK.take() {
                conn.execute_batch(spoil)?;
            }
            self.is_stored(conn, &added)
        });
        let stored = match done {
            Err(CoreError::Db(e))
                if e.sqlite_error_code() == Some(rusqlite::ErrorCode::ConstraintViolation) =>
            {
                false
            }
            done => done?,
        };
        if !stored {
            tracing::warn!(
                source_id = self.source_id,
                "the refreshed rows did not check out; rewriting the catalog"
            );
        }
        Ok(stored)
    }

    /// True when the catalog holds the new list: every row of it in order and
    /// no other, the written ones with their new values, and one row for each
    /// in the tables that follow `items`. The rows left alone were compared
    /// before, and the stamps say that nobody wrote them since. `added` are
    /// the rowids of the added rows.
    fn is_stored(&self, conn: &Connection, added: &[i64]) -> CoreResult<bool> {
        let mut ordered = conn.prepare_cached(
            "SELECT rowid FROM items WHERE source_id = ?1 AND content_type = ?2 ORDER BY position",
        )?;
        for ct in &self.types {
            let want = self.order.get(ct).into_iter().flatten().map(|p| match p {
                Placed::Stored(rowid) => Some(*rowid),
                Placed::Added(i) => added.get(*i).copied(),
            });
            let mut stored = ordered.query(params![self.source_id, ct.as_str()])?;
            for rowid in want {
                match stored.next()? {
                    Some(r) if rowid == Some(r.get(0)?) => {}
                    _ => return Ok(false),
                }
            }
            if stored.next()?.is_some() {
                return Ok(false);
            }
        }
        let mut read = conn.prepare_cached(&format!(
            "SELECT i.{} FROM items i JOIN items_rank r ON r.id = i.rowid AND r.position = i.position AND r.title_len = length(i.title)
               AND r.category_id = i.category_id AND r.non_english = i.non_english AND r.quality = i.quality
             WHERE i.rowid = ?1",
            VALUE_COLUMNS.join(", i.")
        ))?;
        let changed = self.changed.iter().map(|r| (r.rowid, &r.values));
        let new = added
            .iter()
            .copied()
            .zip(self.added.iter().map(|r| &r.values));
        for (rowid, values) in changed.chain(new) {
            let same = read
                .query_row([rowid], |r| {
                    for (i, v) in values.iter().enumerate() {
                        if r.get_ref(i)? != ValueRef::from(v) {
                            return Ok(false);
                        }
                    }
                    Ok(true)
                })
                .optional()?;
            if same != Some(true) {
                return Ok(false);
            }
        }
        Ok(conn
            .prepare_cached(
                "SELECT (SELECT count(*) FROM items) = (SELECT count(*) FROM items_rank)
                    AND (SELECT count(*) FROM items) = (SELECT count(*) FROM items_fts_docsize)",
            )?
            .query_row([], |r| r.get(0))?)
    }

    /// True when the catalog holds the item now and still does with the
    /// patch applied.
    pub(crate) fn keeps(&self, conn: &Connection, ct: ContentType, id: &str) -> CoreResult<bool> {
        let rowid: Option<i64> = conn
            .prepare_cached(
                "SELECT rowid FROM items WHERE source_id = ?1 AND content_type = ?2 AND item_id = ?3",
            )?
            .query_row(params![self.source_id, ct.as_str(), id], |r| r.get(0))
            .optional()?;
        Ok(rowid.is_some_and(|rowid| !self.gone.contains(&rowid)))
    }

    pub(crate) fn gone(&self) -> &[i64] {
        &self.gone
    }

    pub(crate) fn changed(&self) -> &[ChangedRow] {
        &self.changed
    }

    pub(crate) fn added(&self) -> &[AddedRow] {
        &self.added
    }

    /// Rows the catalog holds with the patch applied, per type.
    pub(crate) fn rows_of(&self, ct: ContentType) -> u64 {
        self.counts.get(&ct).copied().unwrap_or(0)
    }

    pub(crate) fn rows(&self) -> u64 {
        self.counts.values().sum()
    }

    /// For the log.
    fn log(&self) {
        #[cfg(test)]
        hooks::PATCHES.set(hooks::PATCHES.get() + 1);
        tracing::info!(
            source_id = self.source_id,
            added = self.added.len(),
            removed = self.gone.len(),
            changed = self.changed.len(),
            renumbered = self.renumbered.len(),
            moved = self.moved.len(),
            "writing what the refresh changed"
        );
    }
}

/// What the tests set and read around a refresh on their own thread.
#[cfg(test)]
pub(crate) mod hooks {
    use std::cell::Cell;
    thread_local! {
        /// Rewrite every catalog, as a first import does.
        pub(crate) static REWRITE: Cell<bool> = const { Cell::new(false) };
        /// Overrides the changes a patch may hold.
        pub(crate) static LIMIT: Cell<Option<usize>> = const { Cell::new(None) };
        /// Runs once when the next comparison is done: what another
        /// connection writes before the refresh takes the write lock.
        pub(crate) static AFTER_COMPARE: Cell<Option<Box<dyn FnOnce()>>> = const { Cell::new(None) };
        /// SQL run once between the next patch and its check.
        pub(crate) static BEFORE_CHECK: Cell<Option<&'static str>> = const { Cell::new(None) };
        /// Patches written.
        pub(crate) static PATCHES: Cell<usize> = const { Cell::new(0) };
    }
}

#[cfg(test)]
mod tests;
