//! A parental item lock re-flags the copies it names and nothing else: the
//! service index is not resolved again for it. The first test counts the
//! rows a lock writes. The others hold the lock flags to what the full
//! resolution pass writes and to a model that reads `parental_locks`
//! itself, over fixed cases and random runs of item and category locks,
//! several sources in one service, titles with only some copies locked,
//! catalog changes, source moves and refreshes cut off half way: a title
//! that shows while it is locked is the failure to catch.

use iptv_core::model::{ContentType, SortDir};
use iptv_core::parental::Hide;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::services::catalogue::ServiceId;
use iptv_core::services::index;
use iptv_core::services::query::{self, QueryEnv, ServiceSort, TitlesQuery};
use iptv_core::{AppState, CoreResult, NoopSink};
use rand::rngs::StdRng;
use rand::seq::SliceRandom;
use rand::{Rng, SeedableRng};
use rusqlite::types::Value as SqlValue;
use rusqlite::{params, Connection};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::Arc;

const SOURCES: [&str; 3] = ["s1", "s2", "s3"];

/// `(category id, type, name)`, the same in every source.
const GROUPS: [(&str, &str, &str); 9] = [
    ("nf", "movie", "NETFLIX MOVIES"),
    ("nf4k", "movie", "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ"),
    ("nffr", "movie", "[FR] NETFLIX"),
    ("dis", "movie", "DISNEY+ MOVIES"),
    ("marvel", "movie", "MARVEL MOVIES"),
    ("plain", "movie", "ACTION"),
    ("nfs", "series", "NETFLIX SERIES"),
    ("hulu", "series", "SRS - HULU [EN]"),
    ("dra", "series", "DRAMA"),
];

/// Few names in many spellings, so most titles have copies in several
/// groups and sources, some kept apart by origin tag or year.
const NAMES: [&str; 6] = [
    "Quillon Bay",
    "Harbor Tin",
    "Marlow",
    "Zorb Eleven",
    "Pale Orchard",
    "Copper Relay",
];
const SHAPES: [&str; 6] = [
    "{}",
    "{} (2019)",
    "{} (2020)",
    "NF - {} (2019) (US)",
    "{} (UK)",
    "4K - {} (2019)",
];

struct App {
    state: Arc<AppState>,
    router: RpcRouter,
    _dir: tempfile::TempDir,
}

fn add_source(c: &Connection, id: &str, position: i64) -> CoreResult<()> {
    c.execute(
        "INSERT INTO sources(id, kind, name, position, created_at, config_json)
         VALUES (?1, 'xtream', ?1, ?2, CURRENT_TIMESTAMP, '{}')",
        params![id, position],
    )?;
    for (pos, (cat, ct, name)) in GROUPS.iter().enumerate() {
        c.execute(
            "INSERT INTO categories(source_id, content_type, category_id, name, position)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![id, ct, cat, name, pos as i64],
        )?;
    }
    Ok(())
}

fn add_item(c: &Connection, r: &Item, title: &str, year: Option<i64>, n: i64) -> CoreResult<()> {
    c.execute(
        "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, rating, added, position)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            r.source,
            r.ct,
            r.id,
            r.category,
            title,
            year,
            (n % 7 != 0).then_some(n as f64 / 10.0),
            (n % 5 != 0).then(|| format!("2025-01-{:02}T00:00:00Z", n % 28 + 1)),
            // Few positions, so preferences tie down to the group and id.
            n % 4,
        ],
    )?;
    Ok(())
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
struct Item {
    source: &'static str,
    ct: &'static str,
    id: String,
    category: &'static str,
}

fn random_item(rng: &mut StdRng, source: &'static str, n: i64) -> (Item, String, Option<i64>) {
    let (category, ct, _) = *GROUPS.choose(rng).unwrap();
    let title = SHAPES
        .choose(rng)
        .unwrap()
        .replace("{}", NAMES.choose(rng).unwrap());
    let year = *[None, Some(2018), Some(2019), Some(2024)]
        .choose(rng)
        .unwrap();
    let item = Item {
        source,
        ct,
        // Ids repeat across sources, as provider ids do.
        id: format!("i{n}"),
        category,
    };
    (item, title, year)
}

async fn app(seed: impl FnOnce(&Connection) -> CoreResult<()> + Send + 'static) -> App {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    state
        .db_call(move |c| {
            for (pos, id) in SOURCES.iter().enumerate() {
                add_source(c, id, pos as i64)?;
            }
            seed(c)
        })
        .await
        .unwrap();
    App {
        state,
        router: build_router(),
        _dir: dir,
    }
}

fn target(kind: &str, i: &Item) -> Value {
    let id = if kind == "item" { &i.id } else { i.category };
    json!({"sourceId": i.source, "contentType": i.ct, "kind": kind, "targetId": id, "name": "Lock"})
}

impl App {
    async fn call(&self, cmd: &str, args: Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args.clone())
            .await
            .unwrap_or_else(|e| panic!("{cmd} {args} failed: {} {:?}", e.message, e.code))
    }

    async fn lock(&self, kind: &str, item: &Item, locked: bool) {
        self.call(
            "parental.setLocked",
            json!({"target": target(kind, item), "locked": locked}),
        )
        .await;
    }

    async fn db<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> CoreResult<T> + Send + 'static,
    ) -> T {
        self.state.db_call(f).await.unwrap()
    }

    /// Runs a refresh whose resolution pass fails after the pairs were
    /// committed, which leaves what a killed process leaves.
    async fn interrupted_refresh(&self) {
        self.db(|c| {
            c.execute_batch(
                "CREATE TRIGGER cut_off BEFORE DELETE ON service_keys BEGIN SELECT RAISE(ABORT, 'cut off'); END;",
            )?;
            // Nothing to resolve leaves nothing to fail.
            let _ = index::refresh(c);
            c.execute_batch("DROP TRIGGER cut_off;")?;
            Ok(())
        })
        .await
    }

    /// Answers `services.list` the way the page asks for it, then holds the
    /// index and the answers to both references.
    async fn check(&self, what: &str) {
        self.call("services.list", Value::Null).await;
        let what = what.to_string();
        self.db(move |c| {
            assert!(index::is_fresh(c)?, "{what}: still stale after an answer");
            let left = tables(c)?;
            check_answers(c, &what)?;
            // The reference: the resolution pass over every service.
            c.execute("DELETE FROM service_index_meta", [])?;
            index::refresh(c)?;
            for (now, full) in left.iter().zip(&tables(c)?) {
                assert_eq!(now.len(), full.len(), "{what}: rows");
                for (a, b) in now.iter().zip(full) {
                    assert_eq!(a, b, "{what}: left is the index, right a full pass");
                }
            }
            Ok(())
        })
        .await
    }
}

/// Every column of the copies, the titles, the groups and the lock hashes.
fn tables(c: &Connection) -> CoreResult<Vec<Vec<Vec<SqlValue>>>> {
    [
        "service_copies",
        "service_keys",
        "service_groups",
        "service_index_locks",
    ]
    .iter()
    .map(|t| {
        let mut stmt = c.prepare(&format!("SELECT * FROM {t}"))?;
        let n = stmt.column_count();
        let rows = stmt.query_map([], |r| (0..n).map(|i| r.get(i)).collect())?;
        let mut rows: Vec<Vec<SqlValue>> = rows.collect::<Result<_, _>>()?;
        rows.sort_by_key(|r| format!("{r:?}"));
        Ok(rows)
    })
    .collect()
}

/// What each title of a service must show, from the copies' keys and the
/// lock list itself rather than any stored lock flag: the first copy in
/// preference that no item or category lock names, and how many there are.
type Shown = BTreeMap<(i64, String, i64), (String, i64)>;

fn expected(c: &Connection, service: ServiceId, hide: bool) -> CoreResult<Shown> {
    let mut stmt = c.prepare(
        "SELECT c.kind, c.fkey, c.ryear, g.source_id || '/' || c.item_id
         FROM service_copies c JOIN service_groups g ON g.gid = c.gid
         WHERE c.service = ?1 AND NOT (?2 AND EXISTS (
           SELECT 1 FROM parental_locks l WHERE l.source_id = g.source_id AND l.content_type = g.content_type
             AND ((l.kind = 'item' AND l.target_id = c.item_id) OR (l.kind = 'category' AND l.target_id = g.category_id))))
         ORDER BY c.kind, c.fkey, c.ryear, c.rank, c.gid, c.item_id",
    )?;
    let mut rows = stmt.query(params![i64::from(service.index()), hide])?;
    let mut out = Shown::new();
    while let Some(r) = rows.next()? {
        out.entry((r.get(0)?, r.get(1)?, r.get(2)?))
            .or_insert((r.get(3)?, 0))
            .1 += 1;
    }
    Ok(out)
}

/// Lists, counts and every order of the titles, in hide mode and out of it.
fn check_answers(c: &Connection, what: &str) -> CoreResult<()> {
    for hide in [true, false] {
        let env = QueryEnv {
            hide: hide.then_some(Hide { auto_adult: true }),
            ..QueryEnv::default()
        };
        let list = query::list(c, &env)?;
        for service in [ServiceId::Netflix, ServiceId::DisneyPlus, ServiceId::Hulu] {
            let want = expected(c, service, hide)?;
            let of = |kind: i64| want.keys().filter(|k| k.0 == kind).count() as i64;
            let tab = list.iter().find(|s| s.id == service);
            assert_eq!(
                tab.map_or((0, 0), |s| (s.movies, s.series)),
                (of(0), of(1)),
                "{what}: services.list {service:?}, hide {hide}"
            );
            let shown: BTreeSet<(String, i64)> = want.into_values().collect();
            let rows = query::rows(c, service, None, None, &env)?;
            assert_eq!(
                rows.first().map_or(0, |r| r.count),
                shown.len() as i64,
                "{what}: services.rows {service:?}, hide {hide}"
            );
            for (sort, dir) in [
                (ServiceSort::Name, SortDir::Asc),
                (ServiceSort::Added, SortDir::Desc),
                (ServiceSort::Year, SortDir::Asc),
            ] {
                let q = TitlesQuery {
                    sort,
                    dir: Some(dir),
                    limit: Some(200),
                    ..TitlesQuery::default()
                };
                let page = query::titles(c, service, &q, &env)?;
                let got: BTreeSet<(String, i64)> = page
                    .items
                    .iter()
                    .map(|t| {
                        let v = serde_json::to_value(&t.item).unwrap();
                        let id = |f: &str| v["ref"][f].as_str().unwrap().to_string();
                        (format!("{}/{}", id("sourceId"), id("itemId")), t.copies)
                    })
                    .collect();
                assert_eq!(
                    got, shown,
                    "{what}: services.titles {service:?} by {sort:?}, hide {hide}"
                );
                assert_eq!(page.total, shown.len() as i64, "{what}: total");
            }
        }
    }
    Ok(())
}

/// Other titles beside the one in three sources; one page holds them all.
const TITLES: i64 = 150;

fn seed_one_title(c: &Connection) -> CoreResult<()> {
    for source in SOURCES {
        add_item(c, &copy_in(source), "Quillon Bay (2019)", None, 1)?;
    }
    for n in 0..TITLES {
        let item = Item {
            source: "s1",
            ct: "movie",
            id: format!("f{n}"),
            category: "nf",
        };
        add_item(c, &item, &format!("Filler {n} (2020)"), None, n)?;
    }
    Ok(())
}

fn copy_in(source: &'static str) -> Item {
    Item {
        source,
        ct: "movie",
        id: "q".into(),
        category: "nf",
    }
}

/// Rows a refresh inserts, changes and deletes.
async fn rows_written(a: &App) -> i64 {
    a.db(|c| {
        let total = |c: &Connection| c.query_row("SELECT total_changes()", [], |r| r.get(0));
        let before: i64 = total(c)?;
        index::refresh(c)?;
        let after: i64 = total(c)?;
        Ok(after - before)
    })
    .await
}

#[tokio::test]
async fn a_lock_rewrites_the_copies_of_its_title_and_no_others() {
    let a = app(seed_one_title).await;
    let built = rows_written(&a).await;
    assert!(built > TITLES, "{built} rows built the index");
    for locked in [true, false] {
        a.lock("item", &copy_in("s1"), locked).await;
        let written = rows_written(&a).await;
        // The copy, its title, the title's three copies, the lock hash and
        // the digest; the resolution pass writes every title of the service.
        assert!(
            (5..=10).contains(&written),
            "locked {locked}: {written} rows written"
        );
        a.check(&format!("locked {locked}")).await;
    }
    // A group lock is read with the answer and leaves the index alone.
    a.lock("category", &copy_in("s1"), true).await;
    assert_eq!(rows_written(&a).await, 0);
    a.check("category lock").await;
}

#[tokio::test]
async fn locking_some_copies_of_a_title_moves_what_it_shows() {
    let a = app(seed_one_title).await;
    a.check("built").await;
    // Every subset of locked copies, reached one lock at a time.
    let mut held = [false; 3];
    for step in [0, 1, 0, 2, 0, 1, 0] {
        held[step] = !held[step];
        a.lock("item", &copy_in(SOURCES[step]), held[step]).await;
        a.check(&format!("copies locked: {held:?}")).await;
    }
    // Two sources locked before one refresh, and the last copy by its group.
    a.lock("item", &copy_in("s1"), true).await;
    a.lock("item", &copy_in("s2"), true).await;
    a.lock("category", &copy_in("s3"), true).await;
    a.check("every copy locked").await;
}

#[tokio::test]
async fn a_lock_after_a_cut_off_source_move_still_gets_the_pass() {
    let a = app(seed_one_title).await;
    a.check("built").await;
    a.call("sources.reorder", json!({"ids": ["s3", "s2", "s1"]}))
        .await;
    a.interrupted_refresh().await;
    let fresh = a.db(|c| index::is_fresh(c)).await;
    assert!(
        !fresh,
        "the copies moved, but the titles still show the old order"
    );
    a.lock("item", &copy_in("s1"), true).await;
    a.check("lock after the cut").await;
}

#[tokio::test]
async fn a_source_removed_during_a_relock_leaves_no_title_behind() {
    let a = app(seed_one_title).await;
    a.check("built").await;
    a.lock("item", &copy_in("s3"), true).await;
    // The removal commits with the relock, so the resolution pass meets it
    // as it meets one that took the lock between the two.
    a.db(|c| {
        c.execute_batch(
            "CREATE TRIGGER removal AFTER UPDATE ON service_index_locks
             BEGIN DELETE FROM sources WHERE id = 's1'; END;",
        )?;
        index::refresh(c)?;
        c.execute_batch("DROP TRIGGER removal;")?;
        let left: i64 = c.query_row("SELECT COUNT(*) FROM sources", [], |r| r.get(0))?;
        assert_eq!(left, 2, "the source went during the refresh");
        Ok(())
    })
    .await;
    a.check("source removed during the relock").await;
}

/// One random change to the locks, the catalog or the order of the sources.
async fn step(a: &App, rng: &mut StdRng, next: &mut i64) -> String {
    let items: Vec<Item> = a
        .db(|c| {
            let mut stmt = c.prepare(
                "SELECT source_id, content_type, item_id, category_id FROM items ORDER BY source_id, content_type, item_id",
            )?;
            let of = |all: &[&'static str], v: String| *all.iter().find(|s| **s == v).unwrap();
            let rows = stmt.query_map([], |r| {
                let category: String = r.get(3)?;
                Ok(Item {
                    source: of(&SOURCES, r.get(0)?),
                    ct: of(&["movie", "series"], r.get(1)?),
                    id: r.get(2)?,
                    category: GROUPS.iter().find(|g| g.0 == category).unwrap().0,
                })
            })?;
            Ok(rows.collect::<Result<_, _>>()?)
        })
        .await;
    let item = items.choose(rng).unwrap().clone();
    match rng.gen_range(0..100) {
        0..=49 => {
            // Leans to locked, so runs meet titles with every copy locked.
            let locked = rng.gen_bool(0.6);
            a.lock("item", &item, locked).await;
            format!("item {item:?} locked {locked}")
        }
        50..=59 => {
            let many: Vec<Value> = items
                .choose_multiple(rng, 12)
                .map(|i| target("item", i))
                .collect();
            let (add, remove) = many.split_at(rng.gen_range(0..=many.len()));
            a.call(
                "parental.setLockedMany",
                json!({"add": add, "remove": remove}),
            )
            .await;
            format!("{} locked, {} unlocked", add.len(), remove.len())
        }
        60..=69 => {
            let locked = rng.gen_bool(0.5);
            a.lock("category", &item, locked).await;
            format!("category {}/{} locked {locked}", item.source, item.category)
        }
        70..=79 => {
            let mut order = SOURCES;
            order.shuffle(rng);
            a.call("sources.reorder", json!({ "ids": order })).await;
            format!("sources in order {order:?}")
        }
        80..=86 => {
            *next += 1;
            let (new, title, year) = random_item(rng, item.source, *next);
            let n = *next;
            let text = format!("{new:?} {title} in, {item:?} out");
            a.db(move |c| {
                add_item(c, &new, &title, year, n)?;
                c.execute(
                    "DELETE FROM items WHERE source_id = ?1 AND content_type = ?2 AND item_id = ?3",
                    params![item.source, item.ct, item.id],
                )?;
                Ok(())
            })
            .await;
            text
        }
        87..=90 => {
            let name = *["NETFLIX KIDS", "HULU", "ACTION", "NETFLIX MOVIES"]
                .choose(rng)
                .unwrap();
            let text = format!("{}/{} renamed {name}", item.source, item.category);
            a.db(move |c| {
                c.execute(
                    "UPDATE categories SET name = ?4 WHERE source_id = ?1 AND content_type = ?2 AND category_id = ?3",
                    params![item.source, item.ct, item.category, name],
                )?;
                Ok(())
            })
            .await;
            text
        }
        91..=93 => {
            // The source goes with its locks and comes back smaller.
            let source = item.source;
            a.call("sources.remove", json!({ "id": source })).await;
            let mut rows = Vec::new();
            for _ in 0..12 {
                *next += 1;
                rows.push((random_item(rng, source, *next), *next));
            }
            a.db(move |c| {
                add_source(c, source, 2)?;
                for ((item, title, year), n) in &rows {
                    add_item(c, item, title, *year, *n)?;
                }
                Ok(())
            })
            .await;
            format!("source {source} removed and added again")
        }
        _ => {
            a.interrupted_refresh().await;
            "refresh cut off".into()
        }
    }
}

#[tokio::test]
async fn random_locks_and_catalog_changes_match_a_full_pass() {
    // More runs than CI needs: RELOCK_SEEDS=500 cargo test ...
    let seeds: u64 = std::env::var("RELOCK_SEEDS")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(6);
    for seed in 0..seeds {
        let mut rng = StdRng::seed_from_u64(seed);
        let mut rows = Vec::new();
        for source in SOURCES {
            for n in 0..30 {
                rows.push((random_item(&mut rng, source, n), n));
            }
        }
        let a = app(move |c| {
            for ((item, title, year), n) in &rows {
                add_item(c, item, title, *year, *n)?;
            }
            for source in SOURCES {
                for ct in [ContentType::Movie, ContentType::Series] {
                    iptv_core::catalog::recount_categories(c, source, ct)?;
                }
            }
            Ok(())
        })
        .await;
        a.check(&format!("seed {seed}, built")).await;
        let mut next = 1000;
        let mut log = Vec::new();
        for _ in 0..40 {
            for _ in 0..rng.gen_range(1..=3) {
                log.push(step(&a, &mut rng, &mut next).await);
            }
            let last = log.len().saturating_sub(4);
            a.check(&format!("seed {seed}, after {:#?}", &log[last..]))
                .await;
        }
    }
}
