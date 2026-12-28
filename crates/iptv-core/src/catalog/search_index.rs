//! The word-prefix pass of [`super::search_groups`] in memory, for large
//! catalogs.
//!
//! SQLite answers a broad prefix ("th", 75k matches on 300k items) by
//! running bm25 for every match and joining every match to `items_rank`:
//! 60-120 ms. This index holds the FTS index's terms with their postings
//! (read from `fts5vocab`), every document's token count and the
//! `items_rank` columns the ranking reads, and computes the same bm25 rank
//! in Rust, so the same query costs the matches' postings and a top-k.
//!
//! The ranks are SQLite's to the bit: the same formula in the same order
//! of operations (`fts5Bm25Function`). A C compiler may fuse a multiply and
//! an add of that formula where Rust does not, so every build checks its
//! scorer against `items_fts.rank` on two queries of the catalog and keeps
//! the variant (plain or fused) that matches every row; when neither does,
//! the catalog is searched in SQL. It tries first the variant a small
//! in-memory probe shows SQLite was compiled to (`sqlite_fuses`), because
//! a small catalog can rank its calibration matches the same either way.
//!
//! The index describes one catalog state: the stamps of
//! `guide_catalog_stamp` (moved by every write that adds, removes or
//! renames an item, and by every catalog rewrite, the only writer of
//! positions) and the FTS averages record (row and token counts). A search
//! uses it only when both still read the same; otherwise it searches in SQL
//! and a background thread reads the new state. Filters whose columns
//! change in place (language, quality, locks, hidden channels and
//! categories) are not in the index: they are checked in SQL on the ranked
//! candidates.

use crate::error::CoreResult;
use crate::model::ContentType;
use parking_lot::Mutex;
use rusqlite::types::ValueRef;
use rusqlite::{Connection, OpenFlags, OptionalExtension, Row};
use std::collections::HashMap;
use std::sync::Arc;

/// Catalogs with fewer FTS rows than this are searched in SQL (a broad
/// prefix there takes a few milliseconds).
const MIN_ROWS: i64 = 20_000;
/// `fts5Bm25Function` constants.
const K1: f64 = 1.2;
const B: f64 = 0.75;
/// `ctype` of a document without an `items_rank` row (or of an unknown
/// type): never in a result, as in the SQL join.
const NO_TYPE: u8 = u8::MAX;
/// Most titles [`SearchIndex::containing`] names: one in this many of its
/// scope. Reading a title by its rowid costs up to about as much as testing
/// this many in a scan of the title index (a library with wide rows).
const TITLES_PER_CANDIDATE: usize = 48;
/// Folded query words kept per index.
const FOLD_CACHE: usize = 4096;

/// The catalog state an index was read at.
#[derive(Clone, PartialEq, Eq, Debug)]
pub(crate) struct Key {
    stamps: Vec<(String, String, i64)>,
    averages: Vec<u8>,
}

/// One ranked match: the `ORDER BY r, l, p, rid` key of the SQL pass.
#[derive(Clone, Copy, Debug, PartialEq)]
pub(crate) struct Hit {
    pub r: f64,
    pub l: i64,
    pub p: i64,
    pub rowid: i64,
}

fn hit_order(a: &Hit, b: &Hit) -> std::cmp::Ordering {
    a.r.total_cmp(&b.r)
        .then(a.l.cmp(&b.l))
        .then(a.p.cmp(&b.p))
        .then(a.rowid.cmp(&b.rowid))
}

/// Query words folded by the FTS tokenizer, on a private in-memory
/// database (the same `unicode61` tokenizer as `items_fts`).
struct Folder {
    conn: Connection,
    cache: HashMap<String, Option<Vec<u8>>>,
}

impl Folder {
    fn new() -> CoreResult<Folder> {
        let conn = Connection::open_in_memory()?;
        conn.execute_batch(
            "CREATE VIRTUAL TABLE q USING fts5(t, tokenize='unicode61');
             CREATE VIRTUAL TABLE qv USING fts5vocab(q, instance);",
        )?;
        Ok(Folder {
            conn,
            cache: HashMap::new(),
        })
    }

    /// The single token `word` folds to; `None` when it folds to none or to
    /// several (FTS5 then matches a phrase, which this index does not).
    fn fold(&mut self, word: &str) -> CoreResult<Option<Vec<u8>>> {
        if let Some(t) = self.cache.get(word) {
            return Ok(t.clone());
        }
        self.conn.execute("DELETE FROM q", [])?;
        self.conn
            .prepare_cached("INSERT INTO q (rowid, t) VALUES (1, ?1)")?
            .execute([word])?;
        let terms: Vec<Vec<u8>> = self
            .conn
            .prepare_cached("SELECT term FROM qv")?
            .query_map([], |r| r.get::<_, String>(0).map(String::into_bytes))?
            .collect::<Result<_, _>>()?;
        let token = match terms.as_slice() {
            [t] => Some(t.clone()),
            _ => None,
        };
        if self.cache.len() >= FOLD_CACHE {
            self.cache.clear();
        }
        self.cache.insert(word.to_owned(), token.clone());
        Ok(token)
    }
}

pub(crate) struct SearchIndex {
    key: Key,
    n_row: i64,
    avgdl: f64,
    /// bm25's length term `1 - b + b * D / avgdl` by token count `D`, for
    /// the lengths titles have (the same expression, so the same bits).
    norms: Vec<f64>,
    /// Score with fused multiply-adds (see the module doc).
    fused: bool,
    /// Terms in FTS order (bytewise), concatenated; `term_end[t]` ends
    /// term `t`, `post_end[t]` its postings (see [`Postings`]).
    terms: Vec<u8>,
    term_end: Vec<u32>,
    post_end: Vec<u32>,
    postings: Vec<u8>,
    /// Every FTS row, by ascending rowid: what the rank and the scope read,
    /// and apart, the tie-breaking order that only the best few read (a
    /// broad prefix visits tens of thousands in posting order).
    docs: Vec<Doc>,
    order: Vec<Order>,
    sources: Vec<String>,
    /// Documents by source and content type (as in [`Doc`]).
    titles: HashMap<(u16, u8), usize>,
    folder: Mutex<Folder>,
}

#[derive(Clone, Copy, Debug)]
struct Doc {
    /// Tokens in the title (the FTS docsize).
    tokens: u32,
    source: u16,
    ctype: u8,
}

#[derive(Clone, Copy, Debug)]
struct Order {
    rowid: u32,
    position: u32,
    title_len: u32,
}

/// The documents of one term, ascending, with the term's frequency in each.
/// Stored as the step from the document before (its lowest bit says whether a
/// frequency other than 1 follows), both as little-endian base-128 numbers:
/// under 2 bytes a posting on a 564k-item library, where two `u32`s took 8.
struct Postings<'a> {
    bytes: std::slice::Iter<'a, u8>,
    doc: u32,
}

impl Postings<'_> {
    fn number(&mut self) -> Option<u64> {
        let mut v = 0;
        for shift in (0..).step_by(7) {
            let b = *self.bytes.next()?;
            v |= u64::from(b & 0x7f) << shift;
            if b < 0x80 {
                break;
            }
        }
        Some(v)
    }
}

impl Iterator for Postings<'_> {
    type Item = (u32, u32);

    fn next(&mut self) -> Option<(u32, u32)> {
        let step = self.number()?;
        self.doc += (step >> 1) as u32;
        let tf = if step & 1 == 0 { 1 } else { self.number()? };
        Some((self.doc, tf as u32))
    }
}

fn put_number(out: &mut Vec<u8>, mut v: u64) {
    while v >= 0x80 {
        out.push(v as u8 | 0x80);
        v >>= 7;
    }
    out.push(v as u8);
}

/// Appends the posting (`doc`, `tf`) after one of document `last` (0 before a
/// term's first).
fn put_posting(out: &mut Vec<u8>, last: u32, doc: u32, tf: u32) {
    put_number(out, u64::from(doc - last) << 1 | u64::from(tf != 1));
    if tf != 1 {
        put_number(out, u64::from(tf));
    }
}

/// A phrase's frequency by document (all zero between calls) and the
/// documents it touched.
type Scratch = (Vec<u32>, Vec<u32>);

thread_local! {
    /// Kept per thread so a search neither allocates nor zeroes a
    /// catalog-sized array.
    static SCRATCH: std::cell::RefCell<Scratch> =
        const { std::cell::RefCell::new((Vec::new(), Vec::new())) };
}

/// A [`Hit`] ordered by [`hit_order`], for a heap of the best.
struct Ranked(Hit);

impl PartialEq for Ranked {
    fn eq(&self, other: &Self) -> bool {
        hit_order(&self.0, &other.0).is_eq()
    }
}
impl Eq for Ranked {}
impl PartialOrd for Ranked {
    fn partial_cmp(&self, other: &Self) -> Option<std::cmp::Ordering> {
        Some(self.cmp(other))
    }
}
impl Ord for Ranked {
    fn cmp(&self, other: &Self) -> std::cmp::Ordering {
        hit_order(&self.0, &other.0)
    }
}

/// SQLite's variable-length integer (FTS5 records use it).
fn varint(buf: &[u8], at: &mut usize) -> Option<u64> {
    let mut v: u64 = 0;
    for i in 0..9 {
        let b = *buf.get(*at)?;
        *at += 1;
        if i == 8 {
            return Some((v << 8) | u64::from(b));
        }
        v = (v << 7) | u64::from(b & 0x7f);
        if b & 0x80 == 0 {
            return Some(v);
        }
    }
    None
}

/// Rows and tokens of the FTS table from its averages record.
fn totals(averages: &[u8]) -> Option<(i64, i64)> {
    let mut at = 0;
    let rows = varint(averages, &mut at)?;
    let tokens = varint(averages, &mut at)?;
    Some((i64::try_from(rows).ok()?, i64::try_from(tokens).ok()?))
}

/// Whether this build's SQLite scores bm25 with fused multiply-adds: the
/// variant a catalog's calibration tries first. A small catalog can rank
/// every calibration match the same either way, and then the first variant
/// tried is kept, so it has to be the one SQLite was compiled to.
fn sqlite_fuses() -> bool {
    static FUSES: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *FUSES.get_or_init(|| probe_fusion().ok().flatten().unwrap_or(false))
}

/// Ranks a two-word query on an in-memory FTS5 table whose documents have
/// many lengths and term counts, and says which scorer variant reproduces
/// every rank: `Some(true)` fused, `Some(false)` plain, `None` when both or
/// neither do.
fn probe_fusion() -> rusqlite::Result<Option<bool>> {
    let conn = Connection::open_in_memory()?;
    conn.execute_batch("CREATE VIRTUAL TABLE p USING fts5(t)")?;
    // (a count, b count, tokens) per rowid.
    let mut docs: Vec<(u32, u32, u32)> = Vec::new();
    for i in 0..96u32 {
        let (a, b, c) = (1 + i % 5, if i % 4 == 0 { 0 } else { 1 + i % 3 }, i % 17);
        let text = [("a", a), ("b", b), ("c", c)]
            .iter()
            .flat_map(|&(w, n)| std::iter::repeat_n(w, n as usize))
            .collect::<Vec<_>>()
            .join(" ");
        conn.execute(
            "INSERT INTO p (rowid, t) VALUES (?1, ?2)",
            rusqlite::params![i + 1, text],
        )?;
        docs.push((a, b, a + b + c));
    }
    let n_row = docs.len() as f64;
    let avgdl = f64::from(docs.iter().map(|d| d.2).sum::<u32>()) / n_row;
    let idf = |hits: usize| {
        let x = ((n_row - hits as f64 + 0.5) / (hits as f64 + 0.5)).ln();
        if x <= 0.0 {
            1e-6
        } else {
            x
        }
    };
    let idfs = [
        idf(docs.len()),
        idf(docs.iter().filter(|d| d.1 > 0).count()),
    ];
    let score = |fused: bool, (a, b, tokens): (u32, u32, u32)| {
        let norm = 1.0 - B + B * f64::from(tokens) / avgdl;
        let mut score = 0.0f64;
        for (f, idf) in [a, b].into_iter().zip(idfs) {
            let f = f64::from(f);
            if fused {
                let term = (f * (K1 + 1.0)) / K1.mul_add(norm, f);
                score = idf.mul_add(term, score);
            } else {
                score += idf * ((f * (K1 + 1.0)) / (f + K1 * norm));
            }
        }
        -score
    };
    let ranks: Vec<(i64, f64)> = conn
        .prepare("SELECT rowid, rank FROM p WHERE p MATCH 'a AND b' ORDER BY rowid")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let matches = |fused: bool| {
        let mine: Vec<(i64, f64)> = docs
            .iter()
            .enumerate()
            .filter(|(_, d)| d.1 > 0)
            .map(|(i, d)| (i as i64 + 1, score(fused, *d)))
            .collect();
        mine.len() == ranks.len()
            && mine
                .iter()
                .zip(&ranks)
                .all(|(m, r)| m.0 == r.0 && m.1.to_bits() == r.1.to_bits())
    };
    Ok(match (matches(false), matches(true)) {
        (true, false) => Some(false),
        (false, true) => Some(true),
        _ => None,
    })
}

fn read_averages(conn: &Connection) -> CoreResult<Option<Vec<u8>>> {
    Ok(conn
        .prepare_cached("SELECT block FROM items_fts_data WHERE id = 1")?
        .query_row([], |r| r.get(0))
        .optional()?)
}

fn read_key(conn: &Connection, averages: Vec<u8>) -> CoreResult<Key> {
    let stamps = conn
        .prepare_cached(
            "SELECT source_id, content_type, stamp FROM guide_catalog_stamp ORDER BY source_id, content_type",
        )?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
        .collect::<Result<_, _>>()?;
    Ok(Key { stamps, averages })
}

/// Column `i` of `r` as bytes (text or blob); empty for anything else.
fn bytes_at<'r>(r: &'r Row<'_>, i: usize) -> CoreResult<&'r [u8]> {
    Ok(match r.get_ref(i)? {
        ValueRef::Text(t) | ValueRef::Blob(t) => t,
        _ => &[],
    })
}

/// Index of the first of `0..n` where `pred` is false (`pred` true then
/// false over the range).
fn partition(n: usize, pred: impl Fn(usize) -> bool) -> usize {
    let (mut lo, mut hi) = (0, n);
    while lo < hi {
        let mid = lo + (hi - lo) / 2;
        if pred(mid) {
            lo = mid + 1;
        } else {
            hi = mid;
        }
    }
    lo
}

impl SearchIndex {
    fn term(&self, t: usize) -> &[u8] {
        let start = if t == 0 {
            0
        } else {
            self.term_end[t - 1] as usize
        };
        &self.terms[start..self.term_end[t] as usize]
    }

    fn postings(&self, t: usize) -> Postings<'_> {
        let start = if t == 0 {
            0
        } else {
            self.post_end[t - 1] as usize
        };
        Postings {
            bytes: self.postings[start..self.post_end[t] as usize].iter(),
            doc: 0,
        }
    }

    /// The terms starting with `prefix`.
    fn prefix_range(&self, prefix: &[u8]) -> std::ops::Range<usize> {
        let n = self.term_end.len();
        let lo = partition(n, |t| self.term(t) < prefix);
        let hi = partition(n, |t| {
            let term = self.term(t);
            term < prefix || term.starts_with(prefix)
        });
        lo..hi
    }

    /// Calls `each` with every document matching all of `prefixes` (AND of
    /// prefix phrases) and its bm25 rank, as `items_fts.rank` computes it.
    fn each_match(
        &self,
        prefixes: &[Vec<u8>],
        fused: bool,
        mut each: impl FnMut(usize, &Doc, f64),
    ) {
        if prefixes.is_empty() {
            return;
        }
        // Taken out for the call and put back zeroed: a panic in between
        // drops them rather than leaving counts behind.
        let (mut freq, mut touched) = SCRATCH.with(|s| std::mem::take(&mut *s.borrow_mut()));
        if freq.len() < self.docs.len() {
            freq.resize(self.docs.len(), 0);
        }
        // The documents matching every phrase so far, with their score so far.
        let mut matches: Vec<(u32, f64)> = Vec::new();
        for (i, prefix) in prefixes.iter().enumerate() {
            for t in self.prefix_range(prefix) {
                for (d, tf) in self.postings(t) {
                    let f = &mut freq[d as usize];
                    if *f == 0 {
                        touched.push(d);
                    }
                    *f += tf;
                }
            }
            // fts5Bm25GetData: log((nRow - nHit + 0.5) / (nHit + 0.5)).
            let n_hit = touched.len() as i64;
            let mut idf = (((self.n_row - n_hit) as f64) + 0.5) / ((n_hit as f64) + 0.5);
            idf = idf.ln();
            if idf <= 0.0 {
                idf = 1e-6;
            }
            if i == 0 {
                matches.extend(touched.iter().map(|&d| (d, 0.0)));
            }
            // fts5Bm25Function: score += aIDF[i] * ((aFreq[i] * (k1 + 1.0))
            // / (aFreq[i] + k1 * (1 - b + b * D / avgdl))).
            matches.retain_mut(|(d, score)| {
                let d = *d as usize;
                if freq[d] == 0 {
                    return false;
                }
                let norm = self.norm(self.docs[d].tokens);
                let a = f64::from(freq[d]);
                if fused {
                    let term = (a * (K1 + 1.0)) / K1.mul_add(norm, a);
                    *score = idf.mul_add(term, *score);
                } else {
                    let term = (a * (K1 + 1.0)) / (a + K1 * norm);
                    *score += idf * term;
                }
                true
            });
            for d in touched.drain(..) {
                freq[d as usize] = 0;
            }
        }
        SCRATCH.with(|s| *s.borrow_mut() = (freq, touched));
        for (d, score) in matches {
            let d = d as usize;
            each(d, &self.docs[d], -score);
        }
    }

    /// The folded token of every word, or `None` when a word folds to no
    /// token or to several.
    pub(crate) fn fold(&self, words: &[&str]) -> CoreResult<Option<Vec<Vec<u8>>>> {
        let mut folder = self.folder.lock();
        let mut out = Vec::with_capacity(words.len());
        for w in words {
            match folder.fold(w)? {
                Some(t) => out.push(t),
                None => return Ok(None),
            }
        }
        Ok(Some(out))
    }

    fn norm(&self, tokens: u32) -> f64 {
        match self.norms.get(tokens as usize) {
            Some(n) => *n,
            None => 1.0 - B + B * f64::from(tokens) / self.avgdl,
        }
    }

    fn hit(&self, d: usize, r: f64) -> Hit {
        let o = &self.order[d];
        Hit {
            r,
            l: o.title_len.into(),
            p: o.position.into(),
            rowid: o.rowid.into(),
        }
    }

    /// Calls `each` with the group, document and rank of every match of
    /// `prefixes` in scope: `group_of` maps a content type (by its index in
    /// [`ContentType::ALL`]) to its group, `source` limits them to one
    /// source.
    fn each_hit(
        &self,
        prefixes: &[Vec<u8>],
        group_of: &[Option<usize>],
        source: Option<&str>,
        mut each: impl FnMut(usize, usize, f64),
    ) {
        let source = match source {
            Some(s) => match self.sources.iter().position(|x| x == s) {
                Some(i) => Some(i as u16),
                None => return,
            },
            None => None,
        };
        self.each_match(prefixes, self.fused, |d, doc, r| {
            let Some(g) = group_of.get(doc.ctype as usize).copied().flatten() else {
                return;
            };
            if source.is_some_and(|s| doc.source != s) {
                return;
            }
            each(g, d, r);
        });
    }

    /// Every match per group, unsorted (see [`Self::each_hit`]).
    pub(crate) fn matches(
        &self,
        prefixes: &[Vec<u8>],
        group_of: &[Option<usize>],
        groups: usize,
        source: Option<&str>,
    ) -> Vec<Vec<Hit>> {
        let mut out: Vec<Vec<Hit>> = vec![Vec::new(); groups];
        self.each_hit(prefixes, group_of, source, |g, d, r| {
            out[g].push(self.hit(d, r))
        });
        out
    }

    /// The rowids of every match in scope, ascending (see
    /// [`Self::each_hit`]).
    pub(crate) fn rowids(
        &self,
        prefixes: &[Vec<u8>],
        group_of: &[Option<usize>],
        source: Option<&str>,
    ) -> Vec<i64> {
        let mut docs: Vec<u32> = Vec::new();
        self.each_hit(prefixes, group_of, source, |_, d, _| docs.push(d as u32));
        // Documents are in rowid order.
        docs.sort_unstable();
        docs.into_iter()
            .map(|d| self.order[d as usize].rowid.into())
            .collect()
    }

    /// The terms that hold `word` anywhere, ascending.
    fn terms_holding(&self, word: &[u8]) -> Vec<usize> {
        let find = memchr::memmem::Finder::new(word);
        let mut found = Vec::new();
        let (mut from, mut t) = (0, 0);
        while let Some(at) = find.find(&self.terms[from..]) {
            let at = from + at;
            while self.term_end[t] as usize <= at {
                t += 1;
            }
            let end = self.term_end[t] as usize;
            if at + word.len() <= end {
                found.push(t);
                from = end;
            } else {
                // It runs from one term into the next.
                from = at + 1;
            }
        }
        found
    }

    /// The rowids, ascending, of the titles of `types` (in one source with
    /// `source`) in which each of `words` (folded, not empty) lies inside some
    /// word: every title that holds a text of those words, and some that do
    /// not. `None` when they, or the postings of the rarest word, are too many
    /// for this to be less work than a scan of the titles.
    pub(crate) fn containing(
        &self,
        words: &[Vec<u8>],
        types: &[ContentType],
        source: Option<&str>,
    ) -> Option<Vec<i64>> {
        let source = match source {
            Some(s) => match self.sources.iter().position(|x| x == s) {
                Some(i) => Some(i as u16),
                None => return Some(Vec::new()),
            },
            None => None,
        };
        // The terms of each word with the size of their postings.
        let mut found: Vec<(usize, Vec<usize>)> = Vec::with_capacity(words.len());
        for word in words {
            let terms = self.terms_holding(word);
            if terms.is_empty() {
                return Some(Vec::new());
            }
            let size = terms.iter().map(|&t| self.postings(t).bytes.len()).sum();
            found.push((size, terms));
        }
        found.sort_unstable_by_key(|f| f.0);
        let in_scope = |s: u16, ctype: u8| {
            source.is_none_or(|x| x == s)
                && ContentType::ALL
                    .get(usize::from(ctype))
                    .is_some_and(|t| types.contains(t))
        };
        let titles: usize = self
            .titles
            .iter()
            .filter(|((s, ctype), _)| in_scope(*s, *ctype))
            .map(|(_, n)| n)
            .sum();
        // One or two bytes a posting: a word in more titles than this names
        // too many, or is in other lists than the ones in scope.
        let most_bytes = (titles / 8).max(1024);
        let mut docs: Option<Vec<u32>> = None;
        for (size, terms) in found {
            // The words left only narrow what the rarer ones found.
            if size > most_bytes {
                break;
            }
            let mut holding: Vec<u32> = terms
                .iter()
                .flat_map(|&t| self.postings(t).map(|(d, _)| d))
                .collect();
            holding.sort_unstable();
            holding.dedup();
            if let Some(before) = &docs {
                holding.retain(|d| before.binary_search(d).is_ok());
            }
            docs = Some(holding);
        }
        // Documents are in rowid order.
        let rowids: Vec<i64> = docs?
            .into_iter()
            .map(|d| d as usize)
            .filter(|&d| in_scope(self.docs[d].source, self.docs[d].ctype))
            .map(|d| self.order[d].rowid.into())
            .collect();
        (rowids.len() <= (titles / TITLES_PER_CANDIDATE).max(64)).then_some(rowids)
    }

    /// The `n` best matches per group in order, with the group's number of
    /// matches (see [`Self::each_hit`]).
    pub(crate) fn best(
        &self,
        prefixes: &[Vec<u8>],
        group_of: &[Option<usize>],
        groups: usize,
        source: Option<&str>,
        n: usize,
    ) -> Vec<(Vec<Hit>, usize)> {
        let mut heaps: Vec<std::collections::BinaryHeap<Ranked>> = (0..groups)
            .map(|_| std::collections::BinaryHeap::with_capacity(n + 1))
            .collect();
        let mut counts = vec![0usize; groups];
        self.each_hit(prefixes, group_of, source, |g, d, r| {
            counts[g] += 1;
            let heap = &mut heaps[g];
            if heap.len() < n {
                heap.push(Ranked(self.hit(d, r)));
            } else if let Some(mut worst) = heap.peek_mut() {
                // The rank alone turns most away, without reading the order.
                if r.total_cmp(&worst.0.r).is_le() {
                    let h = self.hit(d, r);
                    if hit_order(&h, &worst.0).is_lt() {
                        *worst = Ranked(h);
                    }
                }
            }
        });
        heaps
            .into_iter()
            .zip(counts)
            .map(|(heap, count)| {
                let hits = heap.into_sorted_vec().into_iter().map(|r| r.0).collect();
                (hits, count)
            })
            .collect()
    }

    /// Whether `fused` scores every row of `fts` (an FTS5 query) exactly as
    /// `items_fts.rank` does.
    fn agrees(
        &self,
        conn: &Connection,
        fts: &str,
        prefixes: &[Vec<u8>],
        fused: bool,
    ) -> CoreResult<bool> {
        let mut mine: Vec<(i64, f64)> = Vec::new();
        self.each_match(prefixes, fused, |d, _, r| {
            mine.push((self.order[d].rowid.into(), r))
        });
        mine.sort_by_key(|m| m.0);
        let sqlite: Vec<(i64, f64)> = conn
            .prepare("SELECT rowid, rank FROM items_fts WHERE items_fts MATCH ?1 ORDER BY rowid")?
            .query_map([fts], |r| Ok((r.get(0)?, r.get(1)?)))?
            .collect::<Result<_, _>>()?;
        Ok(mine.len() == sqlite.len()
            && mine
                .iter()
                .zip(&sqlite)
                .all(|(a, b)| a.0 == b.0 && a.1.to_bits() == b.1.to_bits()))
    }

    /// Picks the scorer variant that reproduces SQLite's ranks on this
    /// catalog: a broad one-letter prefix (repeated tokens, long and short
    /// titles) and the two commonest terms together (two phrases). `false`
    /// when neither variant does.
    fn calibrate(&mut self, conn: &Connection) -> CoreResult<bool> {
        let mut by_count: Vec<(usize, usize)> = (0..self.term_end.len())
            .map(|t| (self.postings(t).count(), t))
            .collect();
        by_count.sort_unstable_by(|a, b| b.cmp(a));
        let Some(&(_, top)) = by_count.first() else {
            // No term: no query matches anything, in SQL as here.
            return Ok(true);
        };
        let top_term = String::from_utf8_lossy(self.term(top)).into_owned();
        let mut queries: Vec<(String, Vec<Vec<u8>>)> = Vec::new();
        if let Some(c) = top_term.chars().next() {
            let p = c.to_string();
            queries.push((format!("\"{p}\"*"), vec![p.into_bytes()]));
        }
        if let Some(&(_, second)) = by_count.get(1) {
            let s = String::from_utf8_lossy(self.term(second)).into_owned();
            queries.push((
                format!("\"{top_term}\"* \"{s}\"*"),
                vec![top_term.clone().into_bytes(), s.into_bytes()],
            ));
        }
        let first = sqlite_fuses();
        for fused in [first, !first] {
            let mut all = true;
            for (fts, prefixes) in &queries {
                if !self.agrees(conn, fts, prefixes, fused)? {
                    all = false;
                    break;
                }
            }
            if all {
                self.fused = fused;
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Reads the index of the catalog `conn` sees, in one read transaction.
    /// `None` when the catalog has fewer than `min_rows` rows, a row number
    /// or position beyond `u32`, or ranks the scorer cannot reproduce.
    pub(crate) fn build(conn: &Connection, min_rows: i64) -> CoreResult<Option<SearchIndex>> {
        conn.execute_batch(
            "CREATE VIRTUAL TABLE IF NOT EXISTS temp.search_index_vocab USING fts5vocab(main, items_fts, instance)",
        )?;
        let tx = conn.unchecked_transaction()?;
        let Some(averages) = read_averages(&tx)? else {
            return Ok(None);
        };
        let Some((n_row, n_token)) = totals(&averages) else {
            return Ok(None);
        };
        if n_row < min_rows || n_row <= 0 {
            return Ok(None);
        }
        let key = read_key(&tx, averages)?;

        // Documents and their token counts (docsize: one varint per column).
        let mut docs: Vec<Doc> = Vec::with_capacity(n_row as usize);
        let mut order: Vec<Order> = Vec::with_capacity(n_row as usize);
        {
            let mut stmt = tx.prepare("SELECT id, sz FROM items_fts_docsize ORDER BY id")?;
            let mut rows = stmt.query([])?;
            while let Some(r) = rows.next()? {
                let sz: Vec<u8> = r.get(1)?;
                let (mut at, mut n) = (0, 0u64);
                while at < sz.len() {
                    match varint(&sz, &mut at) {
                        Some(v) => n += v,
                        None => return Ok(None),
                    }
                }
                let (Ok(n), Ok(rowid)) = (u32::try_from(n), u32::try_from(r.get::<_, i64>(0)?))
                else {
                    return Ok(None);
                };
                docs.push(Doc {
                    tokens: n,
                    source: 0,
                    ctype: NO_TYPE,
                });
                order.push(Order {
                    rowid,
                    position: 0,
                    title_len: 0,
                });
            }
        }

        // The ranking columns, merged in rowid order.
        let n_docs = docs.len();
        let mut sources: Vec<String> = Vec::new();
        {
            let mut stmt = tx.prepare(
                "SELECT id, source_id, content_type, title_len, position FROM items_rank ORDER BY id",
            )?;
            let mut rows = stmt.query([])?;
            let mut d = 0;
            while let Some(r) = rows.next()? {
                let id: i64 = r.get(0)?;
                while d < n_docs && i64::from(order[d].rowid) < id {
                    d += 1;
                }
                if d == n_docs || i64::from(order[d].rowid) != id {
                    continue;
                }
                let (Ok(title_len), Ok(position)) = (
                    u32::try_from(r.get::<_, i64>(3)?),
                    u32::try_from(r.get::<_, i64>(4)?),
                ) else {
                    return Ok(None);
                };
                order[d].title_len = title_len;
                order[d].position = position;
                let doc = &mut docs[d];
                doc.ctype = std::str::from_utf8(bytes_at(r, 2)?)
                    .ok()
                    .and_then(|ct| ct.parse::<ContentType>().ok())
                    .and_then(|c| ContentType::ALL.iter().position(|x| *x == c))
                    .map_or(NO_TYPE, |i| i as u8);
                let sid = bytes_at(r, 1)?;
                doc.source = match sources.iter().rposition(|s| s.as_bytes() == sid) {
                    Some(i) => i as u16,
                    None => {
                        let Ok(i) = u16::try_from(sources.len()) else {
                            return Ok(None);
                        };
                        sources.push(String::from_utf8_lossy(sid).into_owned());
                        i
                    }
                };
            }
        }

        // Terms and postings, in the index's (term, doc, offset) order.
        let mut terms: Vec<u8> = Vec::new();
        let mut term_end: Vec<u32> = Vec::new();
        let mut post_end: Vec<u32> = Vec::new();
        let mut postings: Vec<u8> = Vec::new();
        {
            let mut stmt = tx.prepare("SELECT term, doc FROM temp.search_index_vocab")?;
            let mut rows = stmt.query([])?;
            // The current (last) term starts at `start` in `terms`; its
            // latest posting is (`d`, `tf`), after one of document `before`.
            let (mut start, mut d, mut tf, mut before) = (0usize, 0usize, 0u32, 0u32);
            while let Some(r) = rows.next()? {
                let term = bytes_at(r, 0)?;
                let doc: i64 = r.get(1)?;
                if term_end.is_empty() || &terms[start..] != term {
                    if !term_end.is_empty() {
                        // Terms come bytewise ascending; anything else is
                        // an index this code does not understand.
                        if term <= &terms[start..] {
                            return Ok(None);
                        }
                        put_posting(&mut postings, before, d as u32, tf);
                        post_end.push(postings.len() as u32);
                    }
                    start = terms.len();
                    terms.extend_from_slice(term);
                    term_end.push(terms.len() as u32);
                    (tf, before) = (0, 0);
                }
                if tf > 0 {
                    match doc.cmp(&order[d].rowid.into()) {
                        std::cmp::Ordering::Less => return Ok(None),
                        std::cmp::Ordering::Equal => {
                            tf += 1;
                            continue;
                        }
                        std::cmp::Ordering::Greater => {
                            put_posting(&mut postings, before, d as u32, tf);
                            before = d as u32;
                        }
                    }
                }
                match order.binary_search_by_key(&doc, |x| x.rowid.into()) {
                    Ok(i) => (d, tf) = (i, 1),
                    Err(_) => return Ok(None),
                }
            }
            if !term_end.is_empty() {
                put_posting(&mut postings, before, d as u32, tf);
                post_end.push(postings.len() as u32);
            }
        }
        tx.finish()?;
        let (Ok(_), Ok(_)) = (u32::try_from(terms.len()), u32::try_from(postings.len())) else {
            return Ok(None);
        };

        let avgdl = (n_token as f64) / (n_row as f64);
        let longest = docs.iter().map(|d| d.tokens).max().unwrap_or(0).min(1023);
        let norms = (0..=longest)
            .map(|t| 1.0 - B + B * f64::from(t) / avgdl)
            .collect();
        let mut titles = HashMap::new();
        for d in &docs {
            *titles.entry((d.source, d.ctype)).or_default() += 1;
        }
        // Kept for as long as the catalog stays: without the room they grew into.
        terms.shrink_to_fit();
        term_end.shrink_to_fit();
        post_end.shrink_to_fit();
        postings.shrink_to_fit();
        let mut index = SearchIndex {
            key,
            n_row,
            avgdl,
            norms,
            fused: false,
            terms,
            term_end,
            post_end,
            postings,
            docs,
            order,
            sources,
            titles,
            folder: Mutex::new(Folder::new()?),
        };
        // Checked in a read transaction of its own: the catalog may have
        // moved on, and then the ranks are not this index's to compare.
        let tx = conn.unchecked_transaction()?;
        let same = read_averages(&tx)?
            .map(|a| read_key(&tx, a))
            .transpose()?
            .is_some_and(|k| k == index.key);
        let ok = same && index.calibrate(&tx)?;
        tx.finish()?;
        Ok(ok.then_some(index))
    }

    /// Approximate heap size, for the log.
    fn bytes(&self) -> usize {
        self.terms.len()
            + 4 * (self.term_end.len() + self.post_end.len())
            + self.postings.len()
            + self.docs.len() * (std::mem::size_of::<Doc>() + std::mem::size_of::<Order>())
    }
}

/// The `limit` best of `hits` by the SQL order that `keep` passes. `keep`
/// gets candidates best first, in growing chunks, and answers which pass.
pub(crate) fn top(
    mut hits: Vec<Hit>,
    limit: usize,
    mut keep: impl FnMut(&[Hit]) -> CoreResult<Vec<bool>>,
) -> CoreResult<Vec<Hit>> {
    let mut out: Vec<Hit> = Vec::with_capacity(limit.min(hits.len()));
    let mut rest: &mut [Hit] = &mut hits;
    let mut chunk = limit.max(32);
    while out.len() < limit && !rest.is_empty() {
        let n = chunk.min(rest.len());
        if n < rest.len() {
            rest.select_nth_unstable_by(n - 1, hit_order);
        }
        let (head, tail) = rest.split_at_mut(n);
        head.sort_unstable_by(hit_order);
        let pass = keep(head)?;
        for (h, ok) in head.iter().zip(pass) {
            if ok {
                out.push(*h);
                if out.len() == limit {
                    break;
                }
            }
        }
        rest = tail;
        chunk = chunk.saturating_mul(4);
    }
    Ok(out)
}

/// The index of one database file: the last one built, and the build in
/// progress.
struct Slot {
    path: String,
    index: Option<Arc<SearchIndex>>,
    building: bool,
    /// A state whose build gave no index; not retried.
    failed: Option<Key>,
}

static SLOT: Mutex<Option<Slot>> = parking_lot::const_mutex(None);

/// Opens `path` for the index build, read-only.
fn open(path: &str) -> CoreResult<Connection> {
    let conn = Connection::open_with_flags(
        path,
        OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )?;
    conn.busy_timeout(std::time::Duration::from_secs(5))?;
    Ok(conn)
}

fn build_at(path: &str) -> CoreResult<Option<SearchIndex>> {
    let started = std::time::Instant::now();
    let index = SearchIndex::build(&open(path)?, MIN_ROWS)?;
    match &index {
        Some(ix) => tracing::debug!(
            docs = ix.docs.len(),
            terms = ix.term_end.len(),
            bytes = ix.bytes(),
            fused = ix.fused,
            ms = started.elapsed().as_millis() as u64,
            "search index built"
        ),
        None => tracing::debug!("search index not built"),
    }
    Ok(index)
}

/// Stores a finished build of `path`, started at catalog state `key`.
fn finish(path: &str, key: Key, built: CoreResult<Option<SearchIndex>>) {
    let mut slot = SLOT.lock();
    let Some(s) = slot.as_mut().filter(|s| s.path == path) else {
        return;
    };
    s.building = false;
    match built {
        Ok(Some(ix)) => {
            s.index = Some(Arc::new(ix));
            s.failed = None;
        }
        Ok(None) => s.failed = Some(key),
        Err(e) => {
            tracing::debug!(error = %e, "search index build failed");
            s.failed = Some(key);
        }
    }
}

/// The current state of the catalog `conn` sees, when it is large enough
/// for an index; `None` otherwise.
fn current_key(conn: &Connection) -> CoreResult<Option<(String, Key)>> {
    let Some(path) = conn.path().filter(|p| !p.is_empty()) else {
        return Ok(None);
    };
    let Some(averages) = read_averages(conn)? else {
        return Ok(None);
    };
    if totals(&averages).is_none_or(|(rows, _)| rows < MIN_ROWS) {
        return Ok(None);
    }
    Ok(Some((path.to_owned(), read_key(conn, averages)?)))
}

/// The index of the catalog state `conn` sees, when one is ready. When
/// none is, starts building it in the background (one build at a time) and
/// answers `None`: the caller searches in SQL meanwhile.
pub(crate) fn current(conn: &Connection) -> CoreResult<Option<Arc<SearchIndex>>> {
    let Some((path, key)) = current_key(conn)? else {
        return Ok(None);
    };
    let mut slot = SLOT.lock();
    if slot.as_ref().is_none_or(|s| s.path != path && !s.building) {
        *slot = Some(Slot {
            path: path.clone(),
            index: None,
            building: false,
            failed: None,
        });
    }
    let Some(s) = slot.as_mut().filter(|s| s.path == path) else {
        return Ok(None);
    };
    if let Some(ix) = s.index.as_ref().filter(|ix| ix.key == key) {
        return Ok(Some(ix.clone()));
    }
    if !s.building && s.failed.as_ref() != Some(&key) {
        s.building = true;
        let spawned = std::thread::Builder::new()
            .name("search-index".into())
            .spawn({
                let (path, key) = (path.clone(), key.clone());
                move || {
                    let built = build_at(&path);
                    finish(&path, key, built);
                }
            });
        if spawned.is_err() {
            s.building = false;
        }
    }
    Ok(None)
}

/// Builds the search index of the catalog `conn` sees now, on this thread,
/// rather than on the first search after a change. True when an index is
/// ready (false for a catalog small enough for SQL, or one the index
/// cannot rank exactly).
pub fn prepare(conn: &Connection) -> CoreResult<bool> {
    let Some((path, key)) = current_key(conn)? else {
        return Ok(false);
    };
    let built = build_at(&path);
    {
        let mut slot = SLOT.lock();
        if slot.as_ref().is_none_or(|s| s.path != path) {
            *slot = Some(Slot {
                path: path.clone(),
                index: None,
                building: false,
                failed: None,
            });
        }
    }
    finish(&path, key, built);
    Ok(current(conn)?.is_some())
}

#[cfg(test)]
mod tests {
    use super::super::{
        fts_query, fts_words, query_named_with, replace_catalog, search_groups_with,
        set_category_hidden, CatalogQuery, CategoryRow, ItemRow, UseIndex, VodFilter,
        FTS_DRIVEN_MAX,
    };
    use super::*;
    use crate::catalog::quality::QualityFilter;
    use crate::live::matcher::Quality;
    use crate::model::{PageQuery, SortDir, SortKey};
    use crate::parental::Hide;
    use proptest::prelude::*;
    use rusqlite::ffi;

    /// Title words: case and diacritic variants that fold together, prefixes
    /// of each other, several scripts, digits.
    const WORDS: &[&str] = &[
        "sky",
        "Sky",
        "SKY",
        "skyline",
        "sport",
        "Sports",
        "spór",
        "Éclair",
        "eclair",
        "straße",
        "STRASSE",
        "İstanbul",
        "istanbul",
        "Σκάι",
        "ΣΚΑΪ",
        "σκ",
        "Первый",
        "первый",
        "канал",
        "中央电视台",
        "中央",
        "الجزيرة",
        "आज",
        "तक",
        "the",
        "The",
        "theatre",
        "1",
        "12",
        "123",
        "4K",
        "HD",
        "a",
        "ab",
        "abc",
    ];
    const SEPARATORS: &[&str] = &[" ", " | ", "-", ": ", "."];

    #[derive(Debug, Clone)]
    struct Item {
        source: usize,
        ct: usize,
        cat: usize,
        words: Vec<(usize, usize)>,
        position: i64,
    }

    fn items() -> impl Strategy<Value = Vec<Item>> {
        let item = (
            0..2usize,
            0..4usize,
            0..3usize,
            prop::collection::vec((0..WORDS.len(), 0..SEPARATORS.len()), 0..7),
            0..6i64,
        )
            .prop_map(|(source, ct, cat, words, position)| Item {
                source,
                ct,
                cat,
                words,
                position,
            });
        prop::collection::vec(item, 1..120)
    }

    #[derive(Debug, Clone)]
    struct Query {
        words: Vec<(usize, usize, bool)>,
        source: Option<usize>,
        per_type: bool,
        limit: usize,
        english_only: bool,
        hide: bool,
        hidden_category: Option<usize>,
    }

    fn queries() -> impl Strategy<Value = Vec<Query>> {
        let q = (
            prop::collection::vec((0..WORDS.len(), 1..7usize, any::<bool>()), 1..4),
            prop::option::of(0..2usize),
            any::<bool>(),
            1..12usize,
            any::<bool>(),
            any::<bool>(),
            prop::option::of(0..3usize),
        )
            .prop_map(
                |(words, source, per_type, limit, english_only, hide, hidden_category)| Query {
                    words,
                    source,
                    per_type,
                    limit,
                    english_only,
                    hide,
                    hidden_category,
                },
            );
        prop::collection::vec(q, 1..8)
    }

    fn title(words: &[(usize, usize)]) -> String {
        let mut s = String::new();
        for (w, sep) in words {
            s.push_str(WORDS[*w]);
            s.push_str(SEPARATORS[*sep]);
        }
        s
    }

    fn query_text(words: &[(usize, usize, bool)]) -> String {
        words
            .iter()
            .map(|(w, n, upper)| {
                let p: String = WORDS[*w].chars().take(*n).collect();
                if *upper {
                    p.to_uppercase()
                } else {
                    p
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    fn catalog(items: &[Item]) -> (tempfile::TempDir, crate::db::DbPool) {
        let dir = tempfile::tempdir().unwrap();
        let pool = crate::db::open_and_migrate(&dir.path().join("t.db")).unwrap();
        let mut conn = pool.get().unwrap();
        for s in ["s0", "s1"] {
            conn.execute(
                "INSERT INTO sources(id, kind, name, config_json) VALUES (?1, 'm3u', ?1, '{}')",
                [s],
            )
            .unwrap();
        }
        let cats: Vec<CategoryRow> = ["News", "XXX Adult", "Sport"]
            .iter()
            .enumerate()
            .map(|(i, name)| CategoryRow {
                category_id: format!("c{i}"),
                name: (*name).into(),
                position: i as i64,
            })
            .collect();
        for source in 0..2 {
            for (ct_i, ct) in ContentType::ALL.iter().enumerate() {
                let rows: Vec<ItemRow> = items
                    .iter()
                    .enumerate()
                    .filter(|(_, it)| it.source == source && it.ct == ct_i)
                    .map(|(i, it)| ItemRow {
                        source_id: format!("s{source}"),
                        content_type: *ct,
                        item_id: format!("i{i}"),
                        category_id: format!("c{}", it.cat),
                        title: title(&it.words),
                        position: it.position,
                        ..Default::default()
                    })
                    .collect();
                replace_catalog(
                    &mut conn,
                    &format!("s{source}"),
                    *ct,
                    &cats,
                    &mut rows.into_iter(),
                )
                .unwrap();
            }
        }
        drop(conn);
        (dir, pool)
    }

    /// The probe tells the scorer variants apart, so a small catalog whose
    /// calibration cannot still gets the variant SQLite was compiled to.
    #[test]
    fn the_fusion_probe_tells_the_variants_apart() {
        assert!(
            probe_fusion().unwrap().is_some(),
            "neither or both scorer variants reproduce the probe's ranks"
        );
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(40))]

        /// The index pass returns the SQL pass's rows in its order, and
        /// scores every match exactly as `items_fts.rank`.
        #[test]
        fn index_matches_sql(items in items(), queries in queries()) {
            let (_dir, pool) = catalog(&items);
            let conn = pool.get().unwrap();
            let ix = SearchIndex::build(&conn, 0).unwrap();
            prop_assert!(ix.is_some(), "no index (calibration failed)");
            let ix = ix.unwrap();
            let live_radio = [ContentType::Live, ContentType::Radio];
            let all = ContentType::ALL;
            for q in queries {
                for (s, ct) in [("s0", ContentType::Live), ("s1", ContentType::Movie)] {
                    for c in ["c0", "c1", "c2"] {
                        set_category_hidden(&conn, s, ct, c, false).unwrap();
                    }
                    if let Some(c) = q.hidden_category {
                        set_category_hidden(&conn, s, ct, &format!("c{c}"), true).unwrap();
                    }
                }
                let text = query_text(&q.words);
                let groups: Vec<&[ContentType]> = if q.per_type {
                    vec![&live_radio, &[ContentType::Movie], &[ContentType::Series]]
                } else {
                    vec![all]
                };
                let source = q.source.map(|s| format!("s{s}"));
                let hide = q.hide.then_some(Hide { auto_adult: true });
                let run = |u: UseIndex<'_>| {
                    search_groups_with(
                        &conn, &text, source.as_deref(), &groups, q.limit,
                        q.english_only, None, hide, u,
                    )
                    .unwrap()
                };
                let sql = run(UseIndex::Never);
                let mem = run(UseIndex::This(&ix));
                prop_assert_eq!(&mem, &sql, "query {:?}", text);

                let words = fts_words(&text);
                let words: Vec<&str> = words.iter().map(String::as_str).collect();
                if let (Some(prefixes), Some(fts)) = (ix.fold(&words).unwrap(), fts_query(&text)) {
                    prop_assert!(
                        ix.agrees(&conn, &fts, &prefixes, ix.fused).unwrap(),
                        "ranks differ for {:?}", text
                    );
                }
            }
        }

        /// A list's search (`query_named`) on the index's matches returns
        /// the SQL's page and total, in every order. Every search here takes
        /// the broad path (no driven-match threshold).
        #[test]
        fn list_matches_sql(
            items in items(),
            queries in queries(),
            shapes in prop::collection::vec((0..4usize, 0..7usize, 0..4i64, any::<bool>()), 8),
            edited in any::<bool>(),
            filtered in any::<bool>(),
        ) {
            // An import numbers a list's rows, so no two share a position; the
            // SQL leaves the order of two that did open.
            let items: Vec<Item> = items
                .into_iter()
                .enumerate()
                .map(|(i, it)| Item { position: it.position * 1000 + i as i64, ..it })
                .collect();
            let (_dir, pool) = catalog(&items);
            let conn = pool.get().unwrap();
            conn.execute_batch(
                "UPDATE items SET rating = position / 1000, year = 1990 + rowid % 5, quality = rowid % 5",
            )
            .unwrap();
            if edited {
                // Hidden channels, and names of the user's own.
                conn.execute_batch(
                    "INSERT INTO channel_edits(source_id, content_type, item_id, hidden, name, original_name, updated_at)
                     SELECT source_id, content_type, item_id, rowid % 3 = 0, iif(rowid % 2 = 0, 'My skyline abc', NULL), title, ''
                     FROM items WHERE content_type IN ('live', 'radio') AND (rowid % 3 = 0 OR rowid % 2 = 0)",
                )
                .unwrap();
            }
            let ix = SearchIndex::build(&conn, 0).unwrap().unwrap();
            let sorts = [
                (None, None),
                (Some(SortKey::Name), None),
                (Some(SortKey::Name), Some(SortDir::Desc)),
                (Some(SortKey::Number), None),
                (Some(SortKey::Added), None),
                (Some(SortKey::Added), Some(SortDir::Asc)),
                (Some(SortKey::Rating), None),
            ];
            for (q, (ct, sort, offset, in_category)) in queries.into_iter().zip(shapes) {
                let source = format!("s{}", q.source.unwrap_or(0));
                let content_type = ContentType::ALL[ct];
                for c in ["c0", "c1", "c2"] {
                    let hidden = q.hidden_category == Some(c[1..].parse().unwrap());
                    set_category_hidden(&conn, &source, content_type, c, hidden).unwrap();
                }
                let (sort, dir) = sorts[sort];
                let cq = CatalogQuery {
                    source_id: source.clone(),
                    content_type,
                    category_id: in_category.then(|| "c0".to_string()),
                    page: PageQuery {
                        offset,
                        limit: q.limit as i64,
                        search: Some(query_text(&q.words)),
                        sort,
                        dir,
                    },
                    include_hidden: false,
                    min_rating: filtered.then_some(2.0),
                    english_only: q.english_only,
                    quality: filtered.then_some(QualityFilter {
                        min: Quality::Hd,
                        hide_untagged: false,
                    }),
                    vod: VodFilter {
                        year_from: filtered.then_some(1991),
                        ..Default::default()
                    },
                };
                let hide = q.hide.then_some(Hide { auto_adult: true });
                // Few matches: SQL reads them by the FTS match (driven); the
                // index lists them all the same. Many: both read them first.
                for driven_max in [FTS_DRIVEN_MAX, 0] {
                    let run =
                        |u: UseIndex<'_>| query_named_with(&conn, &cq, hide, u, driven_max).unwrap();
                    let sql = run(UseIndex::Never);
                    let mem = run(UseIndex::This(&ix));
                    prop_assert_eq!(&mem, &sql, "query {:?} driven_max {}", cq, driven_max);
                }
            }
        }
    }

    /// Text a title may hold or be searched for: words that lie inside each
    /// other, accents (composed and not), several scripts, LIKE wildcards,
    /// quotes and punctuation.
    const PIECES: &[&str] = &[
        "harbor",
        "Harbour",
        "ARBOR",
        "bor",
        "o",
        "or",
        "éclair",
        "e\u{301}clair",
        "ECLAIR",
        "ß",
        "strasse",
        "Straße",
        "первый",
        "Канал",
        "анал",
        "中央电视台",
        "电视",
        "हिन्दी",
        "الجزيرة",
        "Σκάι",
        "İstanbul",
        "100%",
        "a_b",
        "%",
        "_",
        "\\",
        "'",
        "\"",
        "it's",
        "R&B",
        "(1)",
        "[HD]",
        "4K",
        "FHD",
        "SD",
        "1",
        "12",
        "²",
        "Ⅳ",
        "🎬",
        "-",
        ":",
        "  ",
        " ",
        " ",
        " ",
        " | ",
        ".",
    ];

    fn pieces(n: std::ops::Range<usize>) -> impl Strategy<Value = String> {
        prop::collection::vec(0..PIECES.len(), n)
            .prop_map(|p| p.into_iter().map(|i| PIECES[i]).collect())
    }

    /// (piece of a title or text of its own, title, from, length, case)
    type Text = (Option<String>, usize, usize, usize, u8);

    fn texts() -> impl Strategy<Value = Vec<Text>> {
        let text = (
            prop::option::weighted(0.3, pieces(1..4)),
            any::<prop::sample::Index>().prop_map(|i| i.index(1 << 20)),
            0..24usize,
            1..9usize,
            0..4u8,
        );
        prop::collection::vec(text, 12)
    }

    /// The searched text: its own, or a cut from the middle of a title.
    fn cut(titles: &[String], (own, title, from, len, case): &Text) -> String {
        let text = own.clone().unwrap_or_else(|| {
            let t: Vec<char> = titles[title % titles.len()].chars().collect();
            let from = from % t.len().max(1);
            t.iter().skip(from).take(*len).collect()
        });
        match case {
            0 => text.to_uppercase(),
            1 => text.to_lowercase(),
            _ => text,
        }
    }

    proptest! {
        #![proptest_config(ProptestConfig::with_cases(48))]

        /// Text inside words: the index's candidates give the rows, order,
        /// pages and totals of the title scan, in the search of everything
        /// and in a list, under every filter.
        #[test]
        fn substrings_match_sql(
            titles in prop::collection::vec(pieces(1..5), 40..260),
            texts in texts(),
            limit in 1..8usize,
            offset in 0..9i64,
            flags in any::<[bool; 6]>(),
            sort in 0..6usize,
        ) {
            let [hidden_category, english_only, hide, edits, quality, in_category] = flags;
            let items: Vec<Item> = titles
                .iter()
                .enumerate()
                .map(|(i, _)| Item {
                    source: i % 2,
                    ct: [0, 2, 0, 3, 1, 2, 0][i % 7],
                    cat: i % 3,
                    words: Vec::new(),
                    position: i as i64,
                })
                .collect();
            let (_dir, pool) = catalog(&items);
            let conn = pool.get().unwrap();
            for (i, t) in titles.iter().enumerate() {
                conn.execute(
                    "UPDATE items SET title = ?2, number = ?3, rating = ?4, year = ?5, added = ?6, quality = ?7 WHERE item_id = ?1",
                    rusqlite::params![
                        format!("i{i}"), t, (i % 9) as i64, (i % 11) as f64, 1990 + (i % 13) as i64,
                        format!("2026-01-{:02}", 1 + i % 28), (i % 5) as i64,
                    ],
                )
                .unwrap();
            }
            if edits {
                conn.execute_batch(
                    "INSERT INTO channel_edits(source_id, content_type, item_id, hidden, name, original_name, updated_at)
                     SELECT source_id, content_type, item_id, position % 5 = 0, iif(position % 4 = 0, 'My ' || title || ' harbor', NULL), title, ''
                     FROM items WHERE content_type IN ('live', 'radio') AND (position % 5 = 0 OR position % 4 = 0)",
                )
                .unwrap();
            }
            if hidden_category {
                set_category_hidden(&conn, "s0", ContentType::Live, "c1", true).unwrap();
                set_category_hidden(&conn, "s1", ContentType::Movie, "c2", true).unwrap();
            }
            let ix = SearchIndex::build(&conn, 0).unwrap().unwrap();
            let quality = quality.then_some(QualityFilter { min: Quality::Hd, hide_untagged: false });
            let hide = hide.then_some(Hide { auto_adult: true });
            let live_radio = [ContentType::Live, ContentType::Radio];
            let groups: [&[ContentType]; 3] = [&live_radio, &[ContentType::Movie], &[ContentType::Series]];
            let (sort, dir) = [
                (None, None),
                (Some(SortKey::Name), None),
                (Some(SortKey::Name), Some(SortDir::Desc)),
                (Some(SortKey::Number), None),
                (Some(SortKey::Added), None),
                (Some(SortKey::Year), Some(SortDir::Asc)),
            ][sort];
            for (i, text) in texts.iter().enumerate() {
                let text = cut(&titles, text);
                let source = [None, Some("s0"), Some("s1")][i % 3];
                let search = |u: UseIndex<'_>| {
                    search_groups_with(&conn, &text, source, &groups, limit, english_only, quality, hide, u).unwrap()
                };
                prop_assert_eq!(search(UseIndex::This(&ix)), search(UseIndex::Never), "search {:?}", &text);
                let list = CatalogQuery {
                    source_id: source.unwrap_or("s0").into(),
                    content_type: ContentType::ALL[i % 4],
                    category_id: in_category.then(|| format!("c{}", i % 3)),
                    page: PageQuery { offset, limit: limit as i64, search: Some(text), sort, dir },
                    include_hidden: i % 5 == 0,
                    min_rating: (i % 4 == 1).then_some(3.0),
                    english_only,
                    quality,
                    vod: VodFilter { year_from: (i % 4 == 2).then_some(1995), ..Default::default() },
                };
                for driven_max in [FTS_DRIVEN_MAX, 0] {
                    let page = |u: UseIndex<'_>| query_named_with(&conn, &list, hide, u, driven_max).unwrap();
                    prop_assert_eq!(page(UseIndex::This(&ix)), page(UseIndex::Never), "list {:?}", &list);
                }
            }
        }
    }

    /// SQLite's virtual machine steps in `run`, over every cached statement.
    fn steps(conn: &Connection, run: impl Fn()) -> i64 {
        let read = |reset: bool| {
            let mut total = 0;
            let mut stmt = unsafe { ffi::sqlite3_next_stmt(conn.handle(), std::ptr::null_mut()) };
            while !stmt.is_null() {
                total += i64::from(unsafe {
                    ffi::sqlite3_stmt_status(stmt, ffi::SQLITE_STMTSTATUS_VM_STEP, reset.into())
                });
                stmt = unsafe { ffi::sqlite3_next_stmt(conn.handle(), stmt) };
            }
            total
        };
        run();
        read(true);
        run();
        read(false)
    }

    /// 4,000 channels called "Harbor <n>", 20 of them "Lantern", 40 a group.
    fn harbors() -> (tempfile::TempDir, crate::db::DbPool) {
        let items: Vec<Item> = (0..4_000)
            .map(|i| Item {
                source: 0,
                ct: 0,
                cat: 0,
                words: Vec::new(),
                position: i,
            })
            .collect();
        let (dir, pool) = catalog(&items);
        let conn = pool.get().unwrap();
        conn.execute_batch(
            "UPDATE items SET title = iif(position % 200 = 0, 'Lantern ', 'Harbor ') || position, category_id = 'g' || (position / 40);
             INSERT INTO categories(source_id, content_type, category_id, name, position, item_count)
             SELECT source_id, content_type, category_id, category_id, 0, count(*) FROM items GROUP BY category_id;",
        )
        .unwrap();
        drop(conn);
        (dir, pool)
    }

    fn list(search: &str, category_id: Option<&str>) -> CatalogQuery {
        CatalogQuery {
            source_id: "s0".into(),
            content_type: ContentType::Live,
            category_id: category_id.map(Into::into),
            page: PageQuery {
                offset: 0,
                limit: 60,
                search: Some(search.into()),
                sort: None,
                dir: None,
            },
            include_hidden: false,
            min_rating: None,
            english_only: false,
            quality: None,
            vod: VodFilter::default(),
        }
    }

    /// What [`SearchIndex::containing`] rests on, for every character a search
    /// word can be made of: the token it folds to on its own lies inside the
    /// token of a word that holds it, whatever stands around it.
    #[test]
    fn a_character_folds_the_same_inside_a_word() {
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            "CREATE VIRTUAL TABLE w USING fts5(t, tokenize='unicode61');
             CREATE VIRTUAL TABLE v USING fts5vocab(w, instance);
             BEGIN;",
        )
        .unwrap();
        let mut add = db
            .prepare("INSERT INTO w (rowid, t) VALUES (?1, ?2)")
            .unwrap();
        let chars = (0..=u32::from(char::MAX)).filter_map(char::from_u32);
        for c in chars.filter(|c| c.is_alphanumeric()) {
            let at = i64::from(u32::from(c)) * 4;
            let words = [
                format!("{c}"),
                format!("x{c}y"),
                format!("\u{301}{c}\u{301}é"),
                format!("я{c}{c}"),
            ];
            for (i, w) in (0..).zip(words) {
                add.execute(rusqlite::params![at + i, w]).unwrap();
            }
        }
        let mut terms: HashMap<i64, Vec<String>> = HashMap::new();
        let mut read = db.prepare("SELECT doc, term FROM v").unwrap();
        let rows = read.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).unwrap();
        for row in rows {
            let (doc, term) = row.unwrap();
            terms.entry(doc).or_default().push(term);
        }
        let mut checked = 0;
        for (doc, alone) in terms.iter().filter(|(d, t)| *d % 4 == 0 && t.len() == 1) {
            for i in 1..4 {
                let inside = terms.get(&(doc + i)).into_iter().flatten();
                assert!(
                    inside.clone().any(|t| t.contains(&alone[0])),
                    "U+{:04X} {alone:?} is not in {inside:?}",
                    doc / 4
                );
            }
            checked += 1;
        }
        assert!(checked > 90_000, "{checked}");
    }

    /// A substring search does not look at every title.
    #[test]
    fn a_substring_search_reads_its_candidates_only() {
        let (_dir, pool) = harbors();
        let conn = pool.get().unwrap();
        let ix = SearchIndex::build(&conn, 0).unwrap().unwrap();
        for (text, found) in [("zzqx", 0), ("antern", 20)] {
            let n = steps(&conn, || {
                let all = [ContentType::Live];
                let u = UseIndex::This(&ix);
                let hits = search_groups_with(&conn, text, None, &[&all], 60, false, None, None, u)
                    .unwrap();
                assert_eq!(hits[0].len(), found);
            });
            assert!(n < 4_000, "search {text:?}: {n} steps");
            let n = steps(&conn, || {
                let u = UseIndex::This(&ix);
                let page = query_named_with(&conn, &list(text, None), None, u, FTS_DRIVEN_MAX);
                assert_eq!(page.unwrap().total, found as i64);
            });
            assert!(n < 4_000, "list {text:?}: {n} steps");
        }
    }

    #[test]
    fn key_moves_with_titles() {
        let items: Vec<Item> = (0..5)
            .map(|i| Item {
                source: 0,
                ct: 0,
                cat: 0,
                words: vec![(i, 0)],
                position: i as i64,
            })
            .collect();
        let (_dir, pool) = catalog(&items);
        let conn = pool.get().unwrap();
        let ix = SearchIndex::build(&conn, 0).unwrap().unwrap();
        let key = |c: &Connection| read_key(c, read_averages(c).unwrap().unwrap()).unwrap();
        assert_eq!(key(&conn), ix.key);
        conn.execute(
            "UPDATE items SET title = 'Sky One' WHERE item_id = 'i0'",
            [],
        )
        .unwrap();
        assert_ne!(key(&conn), ix.key);
        // Below the size floor there is no index.
        assert!(SearchIndex::build(&conn, 1_000).unwrap().is_none());
    }

    /// Each term is stored once, with one posting per document holding it
    /// (a repeated word counts in the posting's frequency).
    #[test]
    fn terms_and_postings_are_distinct() {
        let items: Vec<Item> = (0..6)
            .map(|i| Item {
                source: 0,
                ct: 0,
                cat: 0,
                words: vec![(0, 0), (0, 0), (4 + i % 2, 0)],
                position: i as i64,
            })
            .collect();
        let (_dir, pool) = catalog(&items);
        let conn = pool.get().unwrap();
        let ix = SearchIndex::build(&conn, 0).unwrap().unwrap();
        conn.execute_batch(
            "CREATE VIRTUAL TABLE temp.vocab_rows USING fts5vocab(main, items_fts, row)",
        )
        .unwrap();
        let (terms, postings, hits): (usize, usize, u32) = conn
            .query_row(
                "SELECT count(*), sum(doc), sum(cnt) FROM temp.vocab_rows",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .unwrap();
        assert_eq!(ix.term_end.len(), terms);
        let stored: Vec<(u32, u32)> = (0..terms).flat_map(|t| ix.postings(t)).collect();
        assert_eq!(stored.len(), postings);
        assert_eq!(stored.iter().map(|p| p.1).sum::<u32>(), hits);
    }

    #[test]
    fn postings_come_back_as_stored() {
        let stored = [
            (0, 1),
            (1, 3),
            (2, 1),
            (130, 200),
            (70_000, 1),
            (u32::MAX, u32::MAX),
        ];
        let (mut bytes, mut last) = (Vec::new(), 0);
        for (doc, tf) in stored {
            put_posting(&mut bytes, last, doc, tf);
            last = doc;
        }
        let read = Postings {
            bytes: bytes.iter(),
            doc: 0,
        };
        assert_eq!(read.collect::<Vec<_>>(), stored);
    }

    #[test]
    fn varints_decode() {
        let mut at = 0;
        assert_eq!(varint(&[0x05], &mut at), Some(5));
        let mut at = 0;
        assert_eq!(varint(&[0x81, 0x00], &mut at), Some(128));
        assert_eq!(at, 2);
        let mut at = 0;
        assert_eq!(varint(&[0x81], &mut at), None);
    }
}
