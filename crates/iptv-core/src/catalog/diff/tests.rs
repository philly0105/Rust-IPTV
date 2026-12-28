//! A refresh written as a patch against the same refresh written as a
//! rewrite: two databases get the same random refreshes and the same user
//! state in between, one through [`CatalogDiff`], one always through
//! [`CatalogWriter`], and every reader must answer the same.
//!
//! `PROPTEST_CASES=<n>` raises the case count for a longer run.

use super::*;
use crate::catalog::search_index::SearchIndex;
use crate::m3u::importer::import_text;
use crate::state::AppState;
use crate::xtream::sync::{replace_catalogs, CatalogPart};
use proptest::prelude::*;
use proptest::test_runner::{Config, TestRunner};
use rusqlite::types::Value;
use std::collections::BTreeMap;

fn config(default: u32) -> Config {
    let cases = std::env::var("PROPTEST_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default);
    Config {
        cases,
        failure_persistence: None,
        max_shrink_iters: 2000,
        ..Config::default()
    }
}

// ---------------------------------------------------------------------------
// Lists
// ---------------------------------------------------------------------------

/// One entry of a provider's list. Small pools, so that equal titles, shared
/// guide ids and exact duplicates are common.
#[derive(Debug, Clone, PartialEq)]
struct Entry {
    kind: u8,
    key: u8,
    name: u8,
    group: u8,
    extra: u8,
}

const NAMES: [&str; 14] = [
    "BBC One",
    "bbc one",
    "BBC One HD",
    "FR: TF1 FHD",
    "TF1 4K",
    "Первый канал",
    "EN - Night Harbor (2019)",
    "Night Harbor",
    "Night Harbour (2019)",
    "DE - Nacht (2001)",
    "Фильм",
    "Iron Queen 2020",
    "Iron Queen",
    "Sky Sports 1 SD",
];
const GROUPS: [&str; 8] = [
    "",
    "UK | News",
    "FRANCE",
    "NETFLIX MOVIES",
    "EN - DISNEY+",
    "Кино",
    "Movies",
    "UNDECLARED",
];

impl Entry {
    fn content_type(&self) -> ContentType {
        match self.kind % 12 {
            0..=5 => ContentType::Live,
            6 => ContentType::Radio,
            7..=9 => ContentType::Movie,
            _ => ContentType::Series,
        }
    }

    fn name(&self) -> &'static str {
        NAMES[usize::from(self.name) % NAMES.len()]
    }

    fn group(&self) -> usize {
        usize::from(self.group) % GROUPS.len()
    }

    fn m3u(&self, token: u8, out: &mut String) {
        let (dir, ext) = match self.content_type() {
            ContentType::Live => ("live", "ts"),
            ContentType::Radio => ("radio", "mp3"),
            ContentType::Movie => ("movie", "mkv"),
            ContentType::Series => ("series", "mkv"),
        };
        out.push_str("#EXTINF:-1");
        if self.extra & 1 != 0 {
            out.push_str(&format!(" tvg-id=\"id{}\"", self.key % 6));
        }
        if self.extra & 2 != 0 {
            out.push_str(&format!(" tvg-chno=\"{}\"", self.key));
        }
        if self.extra & 4 != 0 {
            out.push_str(&format!(" tvg-logo=\"http://l/{}.png\"", self.extra));
        }
        if self.extra & 8 != 0 {
            out.push_str(" catchup=\"default\" catchup-days=\"3\"");
        }
        if self.content_type() == ContentType::Radio {
            out.push_str(" radio=\"true\"");
        }
        out.push_str(&format!(" group-title=\"{}\"", GROUPS[self.group()]));
        let episode = match self.content_type() {
            ContentType::Series => format!(" S01E{:02}", self.key % 9 + 1),
            _ => String::new(),
        };
        out.push_str(&format!(
            ",{}{episode}\nhttp://h/{dir}/u/{token}/{}.{ext}\n",
            self.name(),
            self.key
        ));
    }

    /// The row a panel's entry at `at` maps to.
    fn row(&self, at: i64, running: bool) -> ItemRow {
        let ct = self.content_type();
        let key = i64::from(self.key);
        let title = matches!(ct, ContentType::Movie | ContentType::Series);
        ItemRow {
            content_type: ct,
            item_id: self.key.to_string(),
            category_id: self.group().to_string(),
            title: self.name().into(),
            number: Some(if running { at + 1 } else { key }),
            logo_url: (!title && self.extra & 4 != 0).then(|| format!("http://l/{}", self.extra)),
            poster_url: (title && self.extra & 4 != 0).then(|| format!("http://p/{}", self.extra)),
            backdrop_url: (self.extra & 32 != 0).then(|| "http://b/1".into()),
            rating: (self.extra & 1 != 0).then(|| f64::from(self.extra % 11) / 2.0),
            added: (self.extra & 2 != 0)
                .then(|| format!("2024-01-{:02}T00:00:00Z", self.extra % 28 + 1)),
            year: (self.extra & 8 != 0).then(|| 1990 + i64::from(self.extra % 40)),
            epg_channel_id: (!title && self.extra & 16 != 0).then(|| format!("id{}", key % 6)),
            is_radio: ct == ContentType::Radio,
            extra: serde_json::json!({ "plot": format!("p{}", self.extra % 3) }),
            position: at,
            ..ItemRow::default()
        }
    }
}

fn entry() -> impl Strategy<Value = Entry> {
    (any::<u8>(), 0u8..60, any::<u8>(), any::<u8>(), any::<u8>()).prop_map(
        |(kind, key, name, group, extra)| Entry {
            kind,
            key,
            name,
            group,
            extra,
        },
    )
}

/// What a provider does to its list.
#[derive(Debug, Clone)]
enum Edit {
    Insert(u16, Entry),
    InsertTop(Entry),
    Append(Entry),
    Remove(u16),
    Move(u16, u16),
    Change(u16, Entry),
    /// Another name, group, or logo with the id kept.
    Touch(u16, u8, u8),
    Repeat(u16),
    /// New URLs for every entry.
    Rotate,
    DropGroup(u8),
    Reverse(u16, u16),
}

fn edit() -> impl Strategy<Value = Edit> {
    prop_oneof![
        4 => (any::<u16>(), entry()).prop_map(|(a, e)| Edit::Insert(a, e)),
        2 => entry().prop_map(Edit::InsertTop),
        2 => entry().prop_map(Edit::Append),
        4 => any::<u16>().prop_map(Edit::Remove),
        3 => (any::<u16>(), any::<u16>()).prop_map(|(a, b)| Edit::Move(a, b)),
        2 => (any::<u16>(), entry()).prop_map(|(a, e)| Edit::Change(a, e)),
        4 => (any::<u16>(), any::<u8>(), any::<u8>()).prop_map(|(a, b, c)| Edit::Touch(a, b, c)),
        1 => any::<u16>().prop_map(Edit::Repeat),
        1 => Just(Edit::Rotate),
        1 => any::<u8>().prop_map(Edit::DropGroup),
        1 => (any::<u16>(), any::<u16>()).prop_map(|(a, b)| Edit::Reverse(a, b)),
    ]
}

#[derive(Debug, Clone, Default)]
struct List {
    entries: Vec<Entry>,
    token: u8,
}

impl List {
    fn edit(&mut self, edit: &Edit) {
        let n = self.entries.len();
        let at = |i: &u16| usize::from(*i) % n.max(1);
        match edit {
            Edit::Insert(i, e) => self.entries.insert(at(i), e.clone()),
            Edit::InsertTop(e) => self.entries.insert(0, e.clone()),
            Edit::Append(e) => self.entries.push(e.clone()),
            Edit::Rotate => self.token = self.token.wrapping_add(1),
            _ if n == 0 => {}
            Edit::Remove(i) => {
                self.entries.remove(at(i));
            }
            Edit::Move(i, j) => {
                let e = self.entries.remove(at(i));
                self.entries.insert(usize::from(*j) % n, e);
            }
            Edit::Change(i, e) => self.entries[at(i)] = e.clone(),
            Edit::Touch(i, what, to) => {
                let e = &mut self.entries[usize::from(*i) % n];
                match what % 4 {
                    0 => e.name = *to,
                    1 => e.group = *to,
                    _ => e.extra = *to,
                }
            }
            Edit::Repeat(i) => {
                let e = self.entries[at(i)].clone();
                self.entries.push(e);
            }
            Edit::DropGroup(g) => {
                let g = usize::from(*g) % GROUPS.len();
                self.entries.retain(|e| e.group() != g);
            }
            Edit::Reverse(i, j) => {
                let (a, b) = (at(i).min(at(j)), at(i).max(at(j)));
                self.entries[a..=b].reverse();
            }
        }
    }

    fn m3u(&self) -> String {
        let mut out = String::from("#EXTM3U\n");
        for e in &self.entries {
            e.m3u(self.token, &mut out);
        }
        out
    }

    /// The parts of a panel sync that fetched the types of `kinds`.
    fn parts(&self, kinds: u8, numbers: bool, names: u8) -> Vec<CatalogPart> {
        let sections: [&[ContentType]; 3] = [
            &[ContentType::Live, ContentType::Radio],
            &[ContentType::Movie],
            &[ContentType::Series],
        ];
        let mut parts = Vec::new();
        for (k, types) in sections.iter().enumerate() {
            if kinds & (1 << k) == 0 {
                continue;
            }
            let rows: Vec<ItemRow> = self
                .entries
                .iter()
                .filter(|e| types.contains(&e.content_type()))
                .enumerate()
                .map(|(i, e)| e.row(i as i64, numbers))
                .collect();
            for ct in *types {
                // The last group is never declared; one is renamed.
                let categories = GROUPS[..GROUPS.len() - 1]
                    .iter()
                    .enumerate()
                    .map(|(i, name)| CategoryRow {
                        category_id: i.to_string(),
                        name: if i == usize::from(names % 7) {
                            format!("{name} {}", GROUPS[usize::from(names) % GROUPS.len()])
                        } else {
                            (*name).into()
                        },
                        position: i as i64,
                    })
                    .collect();
                let mut part = CatalogPart::new(
                    *ct,
                    categories,
                    rows.iter()
                        .filter(|r| r.content_type == *ct)
                        .cloned()
                        .collect(),
                );
                part.one_channel_list = k == 0;
                parts.push(part);
            }
        }
        parts
    }
}

// ---------------------------------------------------------------------------
// User state
// ---------------------------------------------------------------------------

/// Something the user does to an item or a category of the source.
#[derive(Debug, Clone)]
struct Act {
    what: u8,
    item: u16,
}

fn act() -> impl Strategy<Value = Act> {
    (any::<u8>(), any::<u16>()).prop_map(|(what, item)| Act { what, item })
}

fn apply_act(conn: &mut Connection, source: &str, act: &Act, clock: i64) {
    let items: Vec<(String, String, String, String)> = conn
        .prepare_cached("SELECT content_type, item_id, title, category_id FROM items WHERE source_id = ?1 ORDER BY content_type, item_id")
        .unwrap()
        .query_map([source], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    if items.is_empty() {
        return;
    }
    let (ct, id, title, category) = &items[usize::from(act.item) % items.len()];
    let channel = matches!(ct.as_str(), "live" | "radio");
    let snapshot = serde_json::json!({ "title": title, "contentType": ct }).to_string();
    let run = |sql: &str, args: &[&dyn rusqlite::ToSql]| {
        conn.execute(sql, args).unwrap();
    };
    match act.what % 16 {
        0 | 1 => run("INSERT OR IGNORE INTO favorites (source_id, content_type, item_id, added_at, position, snapshot_json) VALUES (?1, ?2, ?3, ?4, ?4, ?5)", &[&source, ct, id, &clock, &snapshot]),
        2 => run("DELETE FROM favorites WHERE source_id = ?1 AND content_type = ?2", &[&source, ct]),
        3 | 4 => run("INSERT OR REPLACE INTO playback_positions (source_id, content_type, item_id, position_seconds, duration_seconds, updated_at, snapshot_json, watched) VALUES (?1, ?2, ?3, ?4, 100, ?4, ?5, ?4 % 2)", &[&source, ct, id, &clock, &snapshot]),
        5 => run("INSERT OR REPLACE INTO recent (source_id, content_type, item_id, viewed_at, snapshot_json) VALUES (?1, ?2, ?3, ?4, ?5)", &[&source, ct, id, &clock, &snapshot]),
        6 | 7 if channel => {
            run("INSERT OR REPLACE INTO channel_edits (source_id, content_type, item_id, hidden, name, original_name, updated_at) VALUES (?1, ?2, ?3, ?4 % 2, 'My ' || ?5, ?5, ?4)", &[&source, ct, id, &clock, title]);
            recount_categories(conn, source, ct.parse().unwrap()).unwrap();
            update_counts(conn, source).unwrap();
        }
        6 | 7 => run("INSERT OR IGNORE INTO watchlist (source_id, content_type, item_id, title, added_at) VALUES (?1, ?2, ?3, ?4, ?5)", &[&source, ct, id, title, &clock]),
        8 => run("INSERT OR IGNORE INTO parental_locks (source_id, content_type, kind, target_id, created_at) VALUES (?1, ?2, 'item', ?3, ?4)", &[&source, ct, id, &clock]),
        9 => run("INSERT OR IGNORE INTO parental_locks (source_id, content_type, kind, target_id, created_at) VALUES (?1, ?2, 'category', ?3, ?4)", &[&source, ct, category, &clock]),
        10 | 11 => set_categories_hidden(conn, source, ct.parse().unwrap(), std::slice::from_ref(category)).unwrap(),
        12 if channel => run("INSERT OR REPLACE INTO epg_channel_map (source_id, content_type, item_id, epg_channel_id) VALUES (?1, ?2, ?3, 'mapped')", &[&source, ct, id]),
        12 => run("INSERT OR REPLACE INTO vod_source_pins (match_key, source_id, item_id) VALUES (?2, ?1, ?3)", &[&source, title, id]),
        13 => run("INSERT OR IGNORE INTO downloads (source_id, content_type, item_id, title, url) VALUES (?1, ?2, ?3, ?4, 'u')", &[&source, ct, id, title]),
        14 => run("INSERT OR IGNORE INTO watch_log (day, source_id, content_type, item_id, title, seconds, last_at) VALUES ('d', ?1, ?2, ?3, ?4, ?5, ?5)", &[&source, ct, id, title, &clock]),
        _ if channel => {
            run("INSERT OR IGNORE INTO custom_lists (id, name, position, created_at, updated_at) VALUES ('l', 'l', 0, '', '')", &[]);
            run("INSERT OR IGNORE INTO custom_list_items (list_id, source_id, content_type, item_id, title, position, added_at) VALUES ('l', ?1, ?2, ?3, ?4, ?5, '')", &[&source, ct, id, title, &clock]);
        }
        _ => {}
    }
}

// ---------------------------------------------------------------------------
// Readers
// ---------------------------------------------------------------------------

/// Tables whose rows a refresh moves or leaves alone.
const STATE_TABLES: [&str; 12] = [
    "favorites",
    "recent",
    "playback_positions",
    "downloads",
    "watchlist",
    "channel_edits",
    "custom_list_items",
    "watch_log",
    "epg_channel_map",
    "epg_channel_shift",
    "parental_locks",
    "vod_source_pins",
];

/// Every row of `sql` as text, `skip`ping columns by name.
fn table(conn: &Connection, sql: &str, args: &[&str], skip: &[&str]) -> Vec<String> {
    let mut stmt = conn.prepare(sql).unwrap();
    let names: Vec<String> = stmt.column_names().map(str::to_owned).collect();
    stmt.query_map(rusqlite::params_from_iter(args), |r| {
        let mut out = String::new();
        for (i, name) in names.iter().enumerate() {
            if !skip.contains(&name.as_str()) {
                out.push_str(&format!("{name}={:?} ", r.get::<_, Value>(i)?));
            }
        }
        Ok(out)
    })
    .unwrap()
    .collect::<Result<_, _>>()
    .unwrap()
}

/// What the readers say, by reader. Stored positions are left out: they
/// only order rows, and the orders are all here.
type Answers = BTreeMap<String, Vec<String>>;

fn shown(rows: Vec<NamedRow>) -> Vec<String> {
    rows.into_iter()
        .map(|mut n| {
            n.row.position = 0;
            format!("{n:?}")
        })
        .collect()
}

/// Everything a reader can tell about `source`.
fn answers(conn: &mut Connection, source: &str) -> Answers {
    let mut out = Answers::new();
    let columns = VALUE_COLUMNS.join(", ");
    for ct in ContentType::ALL.iter().copied() {
        let name = ct.as_str();
        out.insert(
            format!("rows {name}"),
            table(
                conn,
                &format!("SELECT item_id, {columns} FROM items WHERE source_id = ?1 AND content_type = ?2 ORDER BY position, rowid"),
                &[source, name],
                &[],
            ),
        );
        out.insert(
            format!("categories {name}"),
            table(
                conn,
                "SELECT * FROM categories WHERE source_id = ?1 AND content_type = ?2 ORDER BY category_id",
                &[source, name],
                &[],
            ),
        );
        let sorts = [
            None,
            Some(SortKey::Name),
            Some(SortKey::Number),
            Some(SortKey::Added),
            Some(SortKey::Rating),
            Some(SortKey::Year),
        ];
        for (i, sort) in sorts.into_iter().enumerate() {
            for (search, english, dir) in [
                (None, false, SortDir::Asc),
                (None, true, SortDir::Desc),
                (Some("b"), false, SortDir::Asc),
                (Some("night"), true, SortDir::Desc),
            ] {
                let page = query_named(
                    conn,
                    &CatalogQuery {
                        source_id: source.into(),
                        content_type: ct,
                        category_id: None,
                        page: PageQuery {
                            offset: 1,
                            limit: 60,
                            search: search.map(str::to_owned),
                            sort,
                            dir: Some(dir),
                        },
                        include_hidden: i % 2 == 0,
                        min_rating: None,
                        english_only: english,
                        quality: None,
                        vod: VodFilter::default(),
                    },
                    None,
                )
                .unwrap();
                let mut rows = shown(page.items);
                rows.push(format!("{} rows", page.total));
                out.insert(
                    format!("page {name} {sort:?} {search:?} {english} {dir:?}"),
                    rows,
                );
            }
        }
        out.insert(
            format!("recent {name}"),
            shown(recently_added(conn, Some(source), ct, 50, true, None).unwrap()),
        );
    }
    let groups: [&[ContentType]; 3] = [
        &[ContentType::Live, ContentType::Radio],
        &[ContentType::Movie],
        &[ContentType::Series],
    ];
    let index = SearchIndex::build(conn, 0).unwrap();
    // The last two start no word: the substring pass.
    for text in ["b", "bbc one", "night", "tf", "iron queen", "ight", "ports"] {
        for scope in [Some(source), None] {
            let mut passes = vec![("sql", UseIndex::Never)];
            if let Some(ix) = &index {
                passes.push(("index", UseIndex::This(ix)));
            }
            for (pass, by) in passes {
                let found =
                    search_groups_with(conn, text, scope, &groups, 1000, false, None, None, by)
                        .unwrap();
                for (g, rows) in found.into_iter().enumerate() {
                    // Between two sources a tie goes by position, which a
                    // patch keeps in step with the list, not equal to it.
                    let mine = rows
                        .into_iter()
                        .filter(|n| n.row.source_id == source)
                        .collect();
                    out.insert(format!("search {text} {scope:?} {pass} {g}"), shown(mine));
                }
            }
        }
    }
    let channels: Vec<(String, String)> = conn
        .prepare("SELECT content_type, item_id FROM items WHERE source_id = ?1 AND content_type IN ('live', 'radio') ORDER BY item_id LIMIT 6")
        .unwrap()
        .query_map([source], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    for (ct, id) in channels {
        let r = ItemRef::new(source, ct.parse().unwrap(), id);
        let (before, after) = neighbors(conn, &r, None, false, None, None).unwrap();
        out.insert(
            format!("neighbors {r:?}"),
            shown(before.into_iter().chain(after).collect()),
        );
    }
    for n in 1..8 {
        let found = channel_by_number(conn, source, n, None, None, None).unwrap();
        out.insert(format!("number {n}"), shown(found.into_iter().collect()));
    }
    out.insert(
        "counts".into(),
        vec![format!("{:?}", source_counts(conn, source).unwrap())],
    );
    for t in STATE_TABLES {
        let mut rows = table(
            conn,
            &format!("SELECT * FROM {t} WHERE source_id = ?1"),
            &[source],
            &["id", "updated_at", "created_at"],
        );
        rows.sort();
        out.insert(t.into(), rows);
    }

    // The service index is brought up to date from the stamps, as the app
    // does after an import, so a stamp that did not move shows here.
    crate::services::index::refresh(conn).unwrap();
    for (name, sql) in [
        ("groups", "SELECT * FROM service_groups WHERE source_id = ?1 ORDER BY content_type, category_id"),
        ("copies", "SELECT c.*, g.category_id FROM service_copies c JOIN service_groups g ON g.gid = c.gid WHERE g.source_id = ?1 ORDER BY service, kind, fkey, ryear, rank, item_id"),
        ("keys", "SELECT k.*, g.category_id FROM service_keys k JOIN service_groups g ON g.gid = k.gid WHERE g.source_id = ?1 ORDER BY service, kind, fkey, ryear"),
    ] {
        out.insert(format!("service {name}"), table(conn, sql, &[source], &["gid", "best_gid"]));
    }
    out
}

/// The tables kept in step with `items` are.
fn assert_sound(conn: &Connection) {
    conn.execute(
        "INSERT INTO items_fts (items_fts, rank) VALUES ('integrity-check', 1)",
        [],
    )
    .expect("the search index matches the titles");
    let count = |sql: &str| conn.query_row(sql, [], |r| r.get::<_, i64>(0)).unwrap();
    let rows = count("SELECT count(*) FROM items");
    assert_eq!(rows, count("SELECT count(*) FROM items_rank"));
    assert_eq!(
        rows,
        count("SELECT count(*) FROM items i JOIN items_rank r ON r.id = i.rowid AND r.source_id = i.source_id AND r.content_type = i.content_type AND r.category_id = i.category_id AND r.non_english = i.non_english AND r.title_len = length(i.title) AND r.position = i.position AND r.quality = i.quality"),
        "items_rank follows the rows"
    );
    assert_eq!(0, count("SELECT count(*) FROM fts_suspend"));
}

// ---------------------------------------------------------------------------
// The property
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct Refresh {
    edits: Vec<Edit>,
    /// Done before the refresh.
    before: Vec<Act>,
    /// Done after the lists were compared and before the write lock.
    meanwhile: Vec<Act>,
    /// Another refresh of the source got in at that moment.
    overtaken: bool,
    /// Changes a patch may hold.
    limit: usize,
    kinds: u8,
    names: u8,
}

fn refresh() -> impl Strategy<Value = Refresh> {
    (
        proptest::collection::vec(edit(), 0..6),
        proptest::collection::vec(act(), 0..4),
        proptest::collection::vec(act(), 0..3),
        prop::bool::weighted(0.15),
        prop_oneof![1 => Just(4usize), 1 => Just(15), 6 => Just(500)],
        1u8..8,
        prop_oneof![3 => Just(0u8), 1 => any::<u8>()],
    )
        .prop_map(
            |(edits, before, meanwhile, overtaken, limit, kinds, names)| Refresh {
                edits,
                before,
                meanwhile,
                overtaken,
                limit,
                kinds,
                names,
            },
        )
}

struct Db {
    state: Arc<AppState>,
    conn: Connection,
    _dir: tempfile::TempDir,
}

impl Db {
    fn new(rt: &tokio::runtime::Runtime) -> Self {
        let dir = tempfile::tempdir().unwrap();
        let state = rt
            .block_on(AppState::new(
                dir.path().to_path_buf(),
                Arc::new(crate::events::NoopSink),
                false,
            ))
            .unwrap();
        let mut conn = Connection::open(state.conn().unwrap().path().unwrap()).unwrap();
        crate::db::configure(&mut conn).unwrap();
        Self {
            state,
            conn,
            _dir: dir,
        }
    }

    fn add_source(&self, id: &str, position: i64) {
        self.conn
            .execute(
                "INSERT INTO sources (id, kind, name, position, config_json) VALUES (?1, 'm3u', ?1, ?2, '{}')",
                params![id, position],
            )
            .unwrap();
        self.conn
            .execute(
                "INSERT INTO m3u_raw (source_id, raw, sha256, fetched_at) VALUES (?1, '', '', '')",
                [id],
            )
            .unwrap();
    }

    fn other(&self) -> Connection {
        let mut c = Connection::open(self.conn.path().unwrap()).unwrap();
        crate::db::configure(&mut c).unwrap();
        c
    }
}

#[derive(Clone, Copy, PartialEq)]
enum Provider {
    M3u,
    /// Channel and title numbers that count the list, or their own.
    Panel {
        running: bool,
    },
}

/// Writes `list` as an import of `provider` does.
fn write(
    state: &AppState,
    conn: &mut Connection,
    source: &str,
    provider: Provider,
    list: &List,
    kinds: u8,
    names: u8,
) -> CoreResult<()> {
    match provider {
        Provider::M3u => import_text(state, conn, source, list.m3u(), None).map(drop),
        Provider::Panel { running } => replace_catalogs(
            conn,
            source,
            list.parts(kinds, running, names),
            None,
            &mut |_| {},
        )
        .map(drop),
    }
}

/// Runs the property for one provider; returns how many refreshes were
/// written as a patch.
fn check(provider: Provider, cases: u32) -> (usize, usize) {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let dbs = std::cell::RefCell::new([Db::new(&rt), Db::new(&rt)]);
    for db in dbs.borrow_mut().iter_mut() {
        // Another source stays in the database throughout.
        db.add_source("other", 0);
        let list = List {
            entries: (0..60u8)
                .map(|i| Entry {
                    kind: i,
                    key: i,
                    name: i,
                    group: i / 3,
                    extra: i,
                })
                .collect(),
            token: 9,
        };
        write(&db.state, &mut db.conn, "other", provider, &list, 7, 0).unwrap();
    }
    let case = std::cell::Cell::new(0);
    let patched = std::cell::Cell::new((0, 0));
    let input = (
        proptest::collection::vec(entry(), 1..50),
        proptest::collection::vec(refresh(), 1..6),
    );
    let run = TestRunner::new(config(cases)).run(&input, |(entries, refreshes)| {
        case.set(case.get() + 1);
        let source = format!("s{}", case.get());
        let [a, b] = &mut *dbs.borrow_mut();
        let mut list = List { entries, token: 0 };
        for db in [&mut *a, &mut *b] {
            db.add_source(&source, 1);
            let _ = write(&db.state, &mut db.conn, &source, provider, &list, 7, 0);
        }
        let mut clock = 0;
        for r in &refreshes {
            let earlier = {
                let mut l = list.clone();
                l.edit(&Edit::Reverse(0, 7));
                l.edit(&Edit::Remove(3));
                l
            };
            for e in &r.edits {
                list.edit(e);
            }
            for db in [&mut *a, &mut *b] {
                for (i, act) in r.before.iter().enumerate() {
                    apply_act(&mut db.conn, &source, act, clock + i as i64);
                }
            }
            clock += 10;

            // The patched database: the rest happens between the comparison
            // and the write.
            let (mut other, state, src, r2) =
                (a.other(), a.state.clone(), source.clone(), r.clone());
            let at = clock;
            let overtaken = earlier.clone();
            hooks::AFTER_COMPARE.set(Some(Box::new(move || {
                if r2.overtaken {
                    let _ = write(&state, &mut other, &src, provider, &overtaken, 7, 0);
                }
                for (i, act) in r2.meanwhile.iter().enumerate() {
                    apply_act(&mut other, &src, act, at + i as i64);
                }
            })));
            hooks::LIMIT.set(Some(r.limit));
            hooks::PATCHES.set(0);
            let ra = write(
                &a.state,
                &mut a.conn,
                &source,
                provider,
                &list,
                r.kinds,
                r.names,
            );
            let (n, of) = patched.get();
            patched.set((n + hooks::PATCHES.get(), of + 1));
            hooks::LIMIT.set(None);
            // No comparison took place: do what it would have met now.
            let pending = hooks::AFTER_COMPARE.take();
            let compared = pending.is_none();

            // The reference: the same in the order it took effect.
            hooks::REWRITE.set(true);
            let meanwhile = |b: &mut Db| {
                if r.overtaken {
                    let _ = write(&b.state, &mut b.conn, &source, provider, &earlier, 7, 0);
                }
                for (i, act) in r.meanwhile.iter().enumerate() {
                    apply_act(&mut b.conn, &source, act, clock + i as i64);
                }
            };
            if compared {
                meanwhile(b);
            }
            let rb = write(
                &b.state,
                &mut b.conn,
                &source,
                provider,
                &list,
                r.kinds,
                r.names,
            );
            hooks::REWRITE.set(false);
            clock += 10;

            prop_assert_eq!(
                ra.as_ref().map_err(ToString::to_string),
                rb.as_ref().map_err(ToString::to_string)
            );
            assert_sound(&a.conn);
            let (x, y) = (answers(&mut a.conn, &source), answers(&mut b.conn, &source));
            for (k, want) in &y {
                prop_assert_eq!(x.get(k), Some(want), "{}", k);
            }
            prop_assert_eq!(x.len(), y.len());
        }
        for db in [&mut *a, &mut *b] {
            crate::sources::store::delete(&mut db.conn, &source).unwrap();
            db.conn.execute("DELETE FROM downloads", []).unwrap();
        }
        assert_sound(&a.conn);
        Ok(())
    });
    if let Err(e) = run {
        panic!("{e}");
    }
    patched.get()
}

fn assert_mostly_patched((patched, of): (usize, usize)) {
    assert!(
        patched * 4 > of,
        "{patched} of {of} refreshes were written as a patch"
    );
}

#[test]
fn a_patched_playlist_reads_like_a_rewritten_one() {
    assert_mostly_patched(check(Provider::M3u, 10));
}

#[test]
fn a_patched_panel_reads_like_a_rewritten_one() {
    assert_mostly_patched(check(Provider::Panel { running: false }, 6));
}

#[test]
fn a_patched_panel_with_running_numbers_reads_like_a_rewritten_one() {
    assert_mostly_patched(check(Provider::Panel { running: true }, 6));
}

// ---------------------------------------------------------------------------
// Positions
// ---------------------------------------------------------------------------

proptest! {
    #![proptest_config(config(256))]

    /// Any order of stored and new rows gets strictly increasing positions,
    /// and no more rows move than have to.
    #[test]
    fn placed_rows_are_in_list_order(
        rows in proptest::collection::vec(prop::option::weighted(0.8, 0i64..400), 0..60),
        spacing in prop_oneof![Just(1i64), Just(16), Just(1024)],
    ) {
        let mut seen = HashSet::new();
        let stored: Vec<Option<i64>> = rows
            .iter()
            .filter(|p| p.is_none_or(|p| seen.insert(p)))
            .map(|p| p.map(|p| (p + 1) * spacing))
            .collect();
        let placed = place(&stored, usize::MAX).unwrap();
        let mut now = stored.clone();
        for (i, p) in &placed {
            prop_assert!(now[*i] != Some(i64::MIN));
            now[*i] = Some(*p);
        }
        prop_assert!(now.iter().all(|p| p.is_some_and(|p| p >= 0)));
        prop_assert!(now.windows(2).all(|w| w[0] < w[1]), "{:?}", now);
        if spacing == 1024 {
            // Room for all: only rows out of order move.
            let kept = longest_increasing(&stored).iter().filter(|k| **k).count();
            let moved = placed.iter().filter(|(i, _)| stored[*i].is_some()).count();
            prop_assert_eq!(moved, stored.iter().flatten().count() - kept);
        }
        prop_assert!(place(&stored, 0).is_none_or(|p| p.iter().all(|(i, _)| stored[*i].is_none())));
    }
}

/// Years of daily refreshes that each put new rows at the same place: the
/// gaps refill from their neighbours, so a refresh moves few rows and hardly
/// ever needs a rewrite.
#[test]
fn the_same_gap_takes_new_rows_for_years() {
    for at in [0usize, 1000, 1999] {
        let apart = |rows: usize| -> Vec<i64> {
            let spacing = Spacing::for_rows(rows as i64);
            (0..rows as i64).map(|i| spacing.position(i)).collect()
        };
        let mut rows = apart(2000);
        let (mut rewrites, mut moved) = (0, 0);
        for _ in 0..2000 {
            let mut stored: Vec<Option<i64>> = rows.iter().copied().map(Some).collect();
            stored.splice(at..at, [None; 5]);
            let Some(placed) = place(&stored, change_limit(rows.len()) - 5) else {
                rewrites += 1;
                rows = apart(stored.len());
                continue;
            };
            for (i, p) in placed {
                moved += usize::from(stored[i].is_some());
                stored[i] = Some(p);
            }
            rows = stored.into_iter().flatten().collect();
            assert!(rows.windows(2).all(|w| w[0] < w[1]));
        }
        assert_eq!(rows.len(), 12_000);
        assert!(
            rewrites < 40 && moved < 2000 * 100,
            "at {at}: {rewrites} rewrites and {moved} rows moved in 2000 refreshes"
        );
    }
}

/// The range has no size at which two rows meet.
#[test]
fn spacing_is_strictly_increasing_at_any_size() {
    for rows in [0, 1, 200_000, 1_100_000, 5_000_000, 3_000_000_000] {
        let s = Spacing::for_rows(rows);
        let mut last = -1;
        // Including lists that grew past what the spacing was made for.
        for p in [0, 1, 2, rows / 2, rows, rows + 1, rows * 2, rows * 4]
            .into_iter()
            .collect::<std::collections::BTreeSet<_>>()
        {
            assert!(s.position(p) > last && s.position(p) < s.position(p + 1));
            last = s.position(p);
        }
        assert!(s.position(rows) <= MAX_POSITION || rows > 2_000_000_000);
    }
    assert_eq!(Spacing::DENSE.position(7), 7);
}

// ---------------------------------------------------------------------------
// Single cases
// ---------------------------------------------------------------------------

/// A playlist of `n` channels without numbers of their own, `skip`ping some.
fn channels(n: usize, skip: &[usize]) -> String {
    let mut out = String::from("#EXTM3U\n");
    for i in (0..n).filter(|i| !skip.contains(i)) {
        out.push_str(&format!(
            "#EXTINF:-1 group-title=\"G{}\",Channel {i}\nhttp://h/live/{i}.ts\n",
            i % 5
        ));
    }
    out
}

fn stored(conn: &Connection) -> Vec<String> {
    table(conn, "SELECT rowid, * FROM items ORDER BY rowid", &[], &[])
}

fn one_source() -> (tokio::runtime::Runtime, Db) {
    let rt = tokio::runtime::Runtime::new().unwrap();
    let db = Db::new(&rt);
    db.add_source("s", 0);
    (rt, db)
}

fn import(db: &mut Db, text: String) -> CoreResult<usize> {
    hooks::PATCHES.set(0);
    import_text(&db.state, &mut db.conn, "s", text, None)?;
    Ok(hooks::PATCHES.get())
}

/// The comparison sees exactly the columns in [`VALUE_COLUMNS`]: a column a
/// migration adds has to join them, or a refresh would not notice that it
/// changed.
#[test]
fn every_column_of_items_is_compared() {
    let (_rt, db) = one_source();
    let mut columns: Vec<String> = db
        .conn
        .prepare("SELECT name FROM pragma_table_info('items')")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut known: Vec<&str> = VALUE_COLUMNS.to_vec();
    known.extend(KEY_COLUMNS);
    columns.sort();
    known.sort();
    assert_eq!(columns, known);
    assert_eq!(VALUE_COLUMNS[NUMBER], "number");
}

/// The button the user presses during a refresh changes nothing the
/// comparison read, so the refresh is still written as a patch.
#[test]
fn a_favourite_saved_during_the_comparison_costs_no_rewrite() {
    let (_rt, mut db) = one_source();
    assert_eq!(
        import(&mut db, channels(50, &[])).unwrap(),
        0,
        "first import"
    );
    let mut other = db.other();
    hooks::AFTER_COMPARE.set(Some(Box::new(move || {
        for item in 0..20 {
            apply_act(&mut other, "s", &Act { what: 0, item }, 1);
        }
    })));
    assert_eq!(import(&mut db, channels(50, &[7])).unwrap(), 1);
    assert!(hooks::AFTER_COMPARE.take().is_none());
    let n: i64 = db
        .conn
        .query_row("SELECT count(*) FROM favorites", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 20);
}

/// Only the rows that changed are written: the others keep their rowids, and
/// a channel removed at the top renumbers the rest without moving them.
#[test]
fn unchanged_rows_are_left_alone() {
    let (_rt, mut db) = one_source();
    import(&mut db, channels(50, &[])).unwrap();
    let rowids = |db: &Db| {
        table(
            &db.conn,
            "SELECT rowid, title, position FROM items ORDER BY position",
            &[],
            &[],
        )
    };
    let before = rowids(&db);
    assert_eq!(import(&mut db, channels(50, &[0])).unwrap(), 1);
    assert_eq!(rowids(&db), before[1..]);
    let numbers = table(
        &db.conn,
        "SELECT DISTINCT off FROM (SELECT number - row_number() OVER (ORDER BY position) AS off FROM items)",
        &[],
        &[],
    );
    assert_eq!(numbers, ["off=Integer(0) "], "numbers count the list");
}

/// The first new row in the middle of a list that was imported without gaps
/// may move too many rows: that refresh rewrites the catalog with gaps, and
/// the next ones find them, until something else rewrites it, which keeps
/// them.
#[test]
fn a_list_without_gaps_gets_them_once() {
    let (_rt, mut db) = one_source();
    import(&mut db, channels(50, &[3, 4, 5, 6])).unwrap();
    hooks::LIMIT.set(Some(10));
    let spaced = |db: &Db| Spacing::stored(&db.conn, "s", &[ContentType::Live]).unwrap();
    assert_eq!(spaced(&db), Spacing::DENSE);
    assert_eq!(
        import(&mut db, channels(50, &[4, 5, 6])).unwrap(),
        0,
        "no room"
    );
    assert_eq!(spaced(&db), Spacing(16));
    assert_eq!(import(&mut db, channels(50, &[5, 6])).unwrap(), 1);
    let renamed = channels(50, &[5, 6]).replace("Channel", "Other");
    assert_eq!(import(&mut db, renamed).unwrap(), 0, "too many changes");
    assert_eq!(spaced(&db), Spacing(16));
    let last = channels(50, &[6]).replace("Channel", "Other");
    assert_eq!(import(&mut db, last).unwrap(), 1);
    hooks::LIMIT.set(None);
    assert_sound(&db.conn);
}

/// A run cancelled after the comparison, or while it writes, changes nothing,
/// and the next refresh works.
#[test]
fn a_cancelled_patch_changes_nothing() {
    let (_rt, mut db) = one_source();
    import(&mut db, channels(1500, &[])).unwrap();
    let before = stored(&db.conn);
    let token = CancellationToken::new();
    let fire = token.clone();
    hooks::AFTER_COMPARE.set(Some(Box::new(move || fire.cancel())));
    let err = import_text(
        &db.state,
        &mut db.conn,
        "s",
        channels(1500, &[0]),
        Some(token),
    )
    .unwrap_err();
    assert!(crate::sources::is_cancelled_error(&err), "{err}");
    assert_eq!(stored(&db.conn), before);

    // While writing: every row is renumbered, more than a batch of them.
    let Outcome::Patch(patch) = ({
        let tx = db.conn.transaction().unwrap();
        let mut diff = CatalogDiff::load(&tx, "s", &[ContentType::Live], true, None)
            .unwrap()
            .unwrap();
        let mut rows = Vec::new();
        for (i, r) in table_rows(&tx).into_iter().skip(1).enumerate() {
            rows.push(ItemRow {
                number: Some(i as i64 + 1),
                position: i as i64,
                ..r
            });
        }
        for r in &rows {
            assert_eq!(diff.offer(r, &extra_json(&r.extra)).unwrap(), Offered::Row);
        }
        diff.finish()
    }) else {
        panic!("a patch");
    };
    assert_eq!(patch.renumbered.len(), 1499);
    let token = CancellationToken::new();
    token.cancel();
    let tx = db
        .conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .unwrap();
    assert!(patch.is_current(&tx).unwrap());
    let err = patch.apply(&tx, Some(&token), &[], || Ok(())).unwrap_err();
    assert!(crate::sources::is_cancelled_error(&err), "{err}");
    drop(tx);
    assert_eq!(stored(&db.conn), before);

    assert_eq!(import(&mut db, channels(1500, &[0])).unwrap(), 1);
    assert_sound(&db.conn);
}

/// The stored channels as their importer made them.
fn table_rows(conn: &Connection) -> Vec<ItemRow> {
    all_live_channels(conn, "s", false, None, None)
        .unwrap()
        .into_iter()
        .map(|n| n.row)
        .collect()
}

/// A source removed after the comparison stays removed, as with a rewrite.
#[test]
fn a_source_removed_during_the_comparison_stays_removed() {
    let (_rt, mut db) = one_source();
    import(&mut db, channels(50, &[])).unwrap();
    let mut other = db.other();
    hooks::AFTER_COMPARE.set(Some(Box::new(move || {
        crate::sources::store::delete(&mut other, "s").unwrap();
    })));
    assert!(import(&mut db, channels(50, &[7])).is_err());
    assert_eq!(hooks::PATCHES.get(), 0);
    for t in [
        "sources",
        "items",
        "items_rank",
        "categories",
        "guide_catalog_stamp",
    ] {
        assert!(
            table(&db.conn, &format!("SELECT * FROM {t}"), &[], &[]).is_empty(),
            "{t}"
        );
    }
    assert_sound(&db.conn);
}

/// Rows another version of the import rules wrote, or whose English-only
/// verdicts are still to be computed, are rewritten.
#[test]
fn a_catalog_in_doubt_is_rewritten() {
    let doubts = [
        "UPDATE app_state SET value = '1' WHERE key = 'm3u_import_version:s'",
        "DELETE FROM app_state WHERE key = 'm3u_import_version:s'",
        "INSERT INTO english_pending (source_id, content_type) VALUES ('s', 'live')",
        "DELETE FROM guide_catalog_stamp",
        "ALTER TABLE items ADD COLUMN later TEXT",
    ];
    let (_rt, mut db) = one_source();
    import(&mut db, channels(50, &[])).unwrap();
    for (i, sql) in doubts.iter().enumerate() {
        db.conn.execute(sql, []).unwrap();
        assert_eq!(import(&mut db, channels(50, &[i])).unwrap(), 0, "{sql}");
        // A column this build does not know stays: no patch from then on.
        let patches = usize::from(!sql.starts_with("ALTER"));
        assert_eq!(
            import(&mut db, channels(50, &[i, 40])).unwrap(),
            patches,
            "after {sql}"
        );
    }
}

/// A provider that changes every logo sent another list as far as the
/// comparison goes: the first rows tell, and the catalog is not read for it.
#[test]
fn another_list_is_told_from_its_first_rows() {
    let (_rt, mut db) = one_source();
    let logos = |v: u8| {
        channels(6000, &[]).replace("EXTINF:-1", &format!("EXTINF:-1 tvg-logo=\"http://l/{v}\""))
    };
    import(&mut db, logos(1)).unwrap();
    hooks::AFTER_COMPARE.set(Some(Box::new(|| {})));
    assert_eq!(import(&mut db, logos(2)).unwrap(), 0);
    assert!(
        hooks::AFTER_COMPARE.take().is_some(),
        "nothing was compared"
    );
    let changed = logos(2).replacen("Channel 3000", "Channel X", 1);
    assert_eq!(import(&mut db, changed).unwrap(), 1);
}

/// Refreshes `from` to `to` as a patch and as a rewrite, with `sql` (user
/// state) run after the comparison; returns the favourites, the same in both.
fn favourites_after(from: &str, to: &str, sql: &'static str) -> Vec<String> {
    let mut both = Vec::new();
    for rewrite in [false, true] {
        let (_rt, mut db) = one_source();
        import(&mut db, from.into()).unwrap();
        let other = db.other();
        let save = move || assert_eq!(other.execute(sql, []).unwrap(), 1, "{sql}");
        hooks::REWRITE.set(rewrite);
        if rewrite {
            save();
        } else {
            hooks::AFTER_COMPARE.set(Some(Box::new(save)));
        }
        let patches = import(&mut db, to.into());
        hooks::REWRITE.set(false);
        patches.unwrap();
        assert!(hooks::AFTER_COMPARE.take().is_none());
        both.push(table(
            &db.conn,
            "SELECT f.content_type, i.title, i.url FROM favorites f LEFT JOIN items i USING (source_id, content_type, item_id)",
            &[],
            &[],
        ));
    }
    assert_eq!(both[0], both[1]);
    both.remove(0)
}

fn entry_line(name: &str, group: &str, url: &str) -> String {
    format!("#EXTINF:-1 group-title=\"{group}\",{name}\nhttp://h/{url}\n")
}

/// A movie favourited while the refresh that makes it an episode compares:
/// the comparison matched the episodes without it, so the rewrite does it.
#[test]
fn a_favourite_saved_during_the_comparison_follows_its_episode() {
    let from = channels(20, &[]) + &entry_line("Lone Film", "Films", "movie/u/1.mkv");
    let to = channels(20, &[]) + &entry_line("Lone Film", "Films", "series/u/1.mkv");
    let found = favourites_after(
        &from,
        &to,
        "INSERT INTO favorites (source_id, content_type, item_id, snapshot_json) SELECT source_id, content_type, item_id, '{}' FROM items WHERE content_type = 'movie'",
    );
    assert_eq!(found.len(), 1);
    assert!(found[0].contains("series"), "{found:?}");
}

/// An entry that kept its id but took the name and group of one that went
/// makes the successor of that one ambiguous, as in a rewrite.
#[test]
fn a_changed_entry_counts_as_a_successor() {
    const SAVE: &str = "INSERT INTO favorites (source_id, content_type, item_id, snapshot_json) SELECT source_id, content_type, item_id, '{}' FROM items WHERE url = 'http://h/a.ts'";
    let from =
        channels(20, &[]) + &entry_line("N", "One", "a.ts") + &entry_line("N", "Two", "b.ts");
    let moved =
        channels(20, &[]) + &entry_line("N", "Two", "b.ts") + &entry_line("N", "One", "c.ts");
    let found = favourites_after(&from, &moved, SAVE);
    assert!(found[0].contains("http://h/c.ts"), "{found:?}");
    let unclear =
        channels(20, &[]) + &entry_line("N", "One", "b.ts") + &entry_line("N", "One", "c.ts");
    let found = favourites_after(&from, &unclear, SAVE);
    assert!(
        found[0].contains("url=Null"),
        "left where it was: {found:?}"
    );
}

/// A patch whose result is not the new list is rolled back, state it moved
/// included, and the catalog is rewritten.
#[test]
fn a_patch_that_does_not_check_out_is_replaced_by_a_rewrite() {
    let spoils = [
        "UPDATE items SET position = 0 WHERE title = 'Channel 30'",
        "UPDATE items SET title = 'X' WHERE title = 'Channel 60'",
        "DELETE FROM items WHERE title = 'Channel 20'",
        "INSERT INTO items (source_id, content_type, item_id, category_id, title) VALUES ('s', 'live', 'extra', 'c', 'X')",
        "UPDATE items_rank SET title_len = 1",
        "DELETE FROM items_rank WHERE id = 5",
        "INSERT INTO items_fts (items_fts, rowid, title) SELECT 'delete', rowid, title FROM items WHERE title = 'Channel 9'",
        // A constraint that fails mid-patch.
        "INSERT INTO items SELECT * FROM items LIMIT 1",
    ];
    let from = channels(60, &[]) + &entry_line("N", "One", "a.ts");
    let to = channels(61, &[4]) + &entry_line("N", "One", "b.ts");
    let run = |spoil: Option<&'static str>, rewrite: bool| {
        let (_rt, mut db) = one_source();
        import(&mut db, from.clone()).unwrap();
        db.conn
            .execute("INSERT INTO favorites (source_id, content_type, item_id, added_at, snapshot_json) SELECT source_id, content_type, item_id, '', '{}' FROM items WHERE url = 'http://h/a.ts'", [])
            .unwrap();
        hooks::REWRITE.set(rewrite);
        hooks::BEFORE_CHECK.set(spoil);
        import(&mut db, to.clone()).unwrap();
        hooks::REWRITE.set(false);
        assert!(hooks::BEFORE_CHECK.take().is_none(), "the check ran");
        assert_sound(&db.conn);
        answers(&mut db.conn, "s")
    };
    let want = run(None, true);
    assert_eq!(run(None, false), want);
    for sql in spoils {
        assert_eq!(run(Some(sql), false), want, "{sql}");
    }
}
