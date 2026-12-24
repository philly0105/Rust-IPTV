//! Streaming page budgets: one service holding 50,000 distinct titles
//! across two sources and several groups, about a third of them in both
//! sources, answers a page of `services.titles` in under 100 ms, and
//! `services.list` and `services.rows` in under 250 ms: in every order and
//! direction, at the first page, deep and on the last page, in each
//! language scope, a facet, a search and a year range; and again with
//! English-only on, and in parental hide mode with 300 item locks.
//!
//! As in `catalog_perf`, the budgets are not scaled in debug builds: the
//! dev profile compiles SQLite at opt-level 1, and a de-duplication that
//! fell off its clustered index (a sort of every row of the service) must
//! fail a plain `cargo test`. Each budget is checked against the fastest of
//! [`TIMED_RUNS`] calls made after a warm-up call; the warm-up of the first
//! command also builds the index, which is timed and printed but not
//! budgeted here (it runs in the background after an import).
//!
//! Run: `cargo test -p iptv-core --test services_perf -- --nocapture`

use iptv_core::catalog::language::is_non_english;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::{AppState, NoopSink};
use rusqlite::params;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Distinct titles of the service.
const TITLES: usize = 50_000;
/// Titles that are series; the rest are movies.
const SERIES: usize = 10_000;
/// Titles of source `a` that source `b` also carries.
const SHARED: usize = 16_667;
/// Titles only source `b` carries (the last ones).
const B_ONLY: usize = 10_000;

/// A page of titles, a search keystroke.
const PAGE_BUDGET: Duration = Duration::from_millis(100);
/// The tab list and a tab's rows, each once per tab open.
const SUMMARY_BUDGET: Duration = Duration::from_millis(250);
const TIMED_RUNS: usize = 3;

/// Movie groups of source `a` (titles spread over them round-robin) and
/// the groups of source `b`.
const A_MOVIE_GROUPS: [&str; 6] = [
    "NETFLIX MOVIES",
    "NETFLIX KIDS",
    "NETFLIX DOCU-MOVIES",
    "NETFLIX MOVIES DOLBY AUDIO",
    "NETFLIX ASIA",
    "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ",
];
const A_SERIES_GROUPS: [&str; 3] = ["NETFLIX SERIES", "NETFLIX REALITY", "NETFLIX ANIME"];
const B_MOVIE_GROUPS: [&str; 2] = ["VOD - NETFLIX [MULTISUB]", "NETFLIX MOVIES"];
const B_SERIES_GROUPS: [&str; 1] = ["SRS - NETFLIX [MULTISUB]"];

const ADJECTIVES: [&str; 25] = [
    "Silver", "Hidden", "Broken", "Quiet", "Golden", "Last", "Burning", "Frozen", "Hollow",
    "Crimson", "Distant", "Wild", "Silent", "Bright", "Lost", "Northern", "Iron", "Paper",
    "Velvet", "Electric", "Sunken", "Restless", "Glass", "Midnight", "Copper",
];
const NOUNS: [&str; 40] = [
    "Harbor", "Garden", "Signal", "Orchard", "Engine", "Lantern", "Meadow", "Circuit", "Canyon",
    "Archive", "Compass", "Station", "Island", "Ledger", "Theory", "Tide", "Summit", "Bridge",
    "Mirror", "Atlas", "Voyage", "Cipher", "Kingdom", "Market", "Pilot", "Riddle", "Season",
    "Shelter", "Witness", "Frontier", "Orbit", "Parade", "Quarry", "Relay", "Saga", "Thread",
    "Valley", "Window", "Echo", "Ember",
];

/// An invented, unique title for index `n`.
fn title(n: usize) -> String {
    format!(
        "{} {} {}",
        ADJECTIVES[n % ADJECTIVES.len()],
        NOUNS[(n / ADJECTIVES.len()) % NOUNS.len()],
        n
    )
}

/// Year of title `n`; about one in five has none.
fn year(n: usize) -> Option<i64> {
    (!n.is_multiple_of(5)).then(|| 1990 + (n % 36) as i64)
}

/// Rating of title `n`; about one in six has none.
fn rating(n: usize) -> Option<f64> {
    (!n.is_multiple_of(6)).then_some(5.0 + (n % 45) as f64 / 10.0)
}

fn added(n: usize) -> String {
    let day = n % 700;
    format!(
        "2024-{:02}-{:02}T{:02}:{:02}:00Z",
        1 + (day / 28) % 12,
        1 + day % 28,
        n % 24,
        n % 60
    )
}

fn timed_sync(name: &str, f: impl FnOnce()) {
    let started = Instant::now();
    f();
    eprintln!("{name}: {:?}", started.elapsed());
}

struct Fixture {
    state: Arc<AppState>,
    router: RpcRouter,
    _dir: tempfile::TempDir,
}

async fn fixture() -> Fixture {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    let st = state.clone();
    timed_sync("fixture write", || {
        let mut c = st.conn().unwrap();
        let tx = c.transaction().unwrap();
        for (id, pos) in [("a", 0), ("b", 1)] {
            tx.execute(
                "INSERT INTO sources(id, kind, name, position, created_at, config_json)
                 VALUES (?1, 'xtream', ?1, ?2, CURRENT_TIMESTAMP, '{}')",
                params![id, pos],
            )
            .unwrap();
        }
        let groups: [(&str, &str, &[&str]); 4] = [
            ("a", "movie", &A_MOVIE_GROUPS),
            ("a", "series", &A_SERIES_GROUPS),
            ("b", "movie", &B_MOVIE_GROUPS),
            ("b", "series", &B_SERIES_GROUPS),
        ];
        for (src, ct, names) in groups {
            for (i, name) in names.iter().enumerate() {
                tx.execute(
                    "INSERT INTO categories(source_id, content_type, category_id, name, position)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![src, ct, format!("{ct}{i}"), name, i as i64],
                )
                .unwrap();
            }
        }
        // Two unrelated groups, so the scan has rows to skip.
        tx.execute(
            "INSERT INTO categories(source_id, content_type, category_id, name, position)
             VALUES ('a', 'movie', 'other', 'ACTION CLASSICS', 99)",
            [],
        )
        .unwrap();
        let mut ins = tx
            .prepare(
                "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, rating, added, backdrop_url, position, non_english)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            )
            .unwrap();
        let mut put = |src: &str, n: usize, copy: bool| {
            let series = n >= TITLES - SERIES;
            let ct = if series { "series" } else { "movie" };
            let names: &[&str] = match (src, series) {
                ("a", false) => &A_MOVIE_GROUPS,
                ("a", true) => &A_SERIES_GROUPS,
                ("b", false) => &B_MOVIE_GROUPS,
                _ => &B_SERIES_GROUPS,
            };
            let g = n % names.len();
            let t = title(n);
            // The second copy of a shared title sometimes lacks its year,
            // so the year rule has work to do.
            let y = if copy && n.is_multiple_of(7) {
                None
            } else {
                year(n)
            };
            ins.execute(params![
                src,
                ct,
                format!("{src}{n}"),
                format!("{ct}{g}"),
                t,
                y,
                rating(n),
                added(n),
                (n.is_multiple_of(3)).then_some("http://127.0.0.1:9/b.jpg"),
                n as i64,
                is_non_english(&t, Some(names[g])),
            ])
            .unwrap();
        };
        for n in 0..TITLES - B_ONLY {
            put("a", n, false);
        }
        for n in 0..SHARED {
            put("b", n * 2, true);
        }
        for n in TITLES - B_ONLY..TITLES {
            put("b", n, false);
        }
        for n in 0..500 {
            ins.execute(params![
                "a",
                "movie",
                format!("o{n}"),
                "other",
                format!("Other Film {n}"),
                2000,
                Option::<f64>::None,
                Option::<String>::None,
                Option::<String>::None,
                n as i64,
                false
            ])
            .unwrap();
        }
        drop(ins);
        for (src, ct) in [
            ("a", "movie"),
            ("a", "series"),
            ("b", "movie"),
            ("b", "series"),
        ] {
            iptv_core::catalog::recount_categories(&tx, src, ct.parse().unwrap()).unwrap();
        }
        tx.commit().unwrap();
    });
    Fixture {
        state,
        router: build_router(),
        _dir: dir,
    }
}

impl Fixture {
    async fn call(&self, cmd: &str, args: &Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args.clone())
            .await
            .unwrap_or_else(|e| panic!("{cmd}: {e:?}"))
    }

    /// One warm-up call, then the fastest of [`TIMED_RUNS`].
    async fn timed(&self, cmd: &str, args: Value) -> (Value, Duration) {
        self.call(cmd, &args).await;
        let mut best = Duration::MAX;
        let mut last = Value::Null;
        for _ in 0..TIMED_RUNS {
            let started = Instant::now();
            last = self.call(cmd, &args).await;
            best = best.min(started.elapsed());
        }
        (last, best)
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_50k_title_service_pages_within_budget() {
    let f = fixture().await;

    let started = Instant::now();
    let report = iptv_core::services::index::refresh_now(&f.state)
        .await
        .unwrap();
    eprintln!("index build: {:?} ({report:?})", started.elapsed());
    assert_eq!(report.rebuilt, 6, "two sources, three indexed types");
    assert_eq!(report.titles, TITLES - B_ONLY + SHARED + B_ONLY);

    let mut over = Vec::new();
    let mut check = |name: &str, took: Duration, budget: Duration| {
        eprintln!("{name}: {took:?} (budget {budget:?})");
        if took > budget {
            over.push(format!("{name} took {took:?}, budget {budget:?}"));
        }
    };

    let (first, took) = f
        .timed("services.titles", json!({"service": "netflix"}))
        .await;
    check("services.titles first page", took, PAGE_BUDGET);
    assert_eq!(first["total"], TITLES as i64, "every title once");
    assert_eq!(first["items"].as_array().unwrap().len(), 40);

    let (deep, took) = f
        .timed(
            "services.titles",
            json!({"service": "netflix", "offset": 20_000, "limit": 40}),
        )
        .await;
    check("services.titles offset 20000", took, PAGE_BUDGET);
    assert_eq!(deep["items"].as_array().unwrap().len(), 40);
    assert_eq!(deep["total"], TITLES as i64);

    let (found, took) = f
        .timed(
            "services.titles",
            json!({"service": "netflix", "search": "silver harbor"}),
        )
        .await;
    check("services.titles search", took, PAGE_BUDGET);
    let hits = found["total"].as_i64().unwrap();
    assert!(hits > 0, "the search finds titles");
    for t in found["items"].as_array().unwrap() {
        let name = t["item"]["title"].as_str().unwrap().to_lowercase();
        assert!(name.contains("silver") && name.contains("harbor"), "{name}");
    }

    let (_, took) = f
        .timed(
            "services.titles",
            json!({"service": "netflix", "kind": "movie", "sort": "rating", "offset": 10_000}),
        )
        .await;
    check("services.titles rating offset 10000", took, PAGE_BUDGET);

    let (_, took) = f
        .timed(
            "services.titles",
            json!({"service": "netflix", "facet": "kids", "sort": "name"}),
        )
        .await;
    check("services.titles kids by name", took, PAGE_BUDGET);

    let (list, took) = f.timed("services.list", json!(null)).await;
    check("services.list", took, SUMMARY_BUDGET);
    assert_eq!(list[0]["id"], "netflix");
    assert_eq!(list[0]["movies"], (TITLES - SERIES) as i64);
    assert_eq!(list[0]["series"], SERIES as i64);
    assert_eq!(list.as_array().unwrap().len(), 1);

    let (rows, took) = f
        .timed("services.rows", json!({"service": "netflix"}))
        .await;
    check("services.rows", took, SUMMARY_BUDGET);
    let ids: Vec<&str> = rows
        .as_array()
        .unwrap()
        .iter()
        .map(|r| r["id"].as_str().unwrap())
        .collect();
    assert_eq!(&ids[..4], ["new", "top", "new-series", "new-movies"]);
    assert!(ids.contains(&"facet-kids"), "{ids:?}");
    assert_eq!(ids.iter().filter(|i| i.starts_with("year-")).count(), 3);

    let (_, took) = f
        .timed(
            "services.rows",
            json!({"service": "netflix", "kind": "series", "lang": "multisub"}),
        )
        .await;
    check("services.rows series multisub", took, SUMMARY_BUDGET);

    // Writing the title rows reads the copies in key order: no sort of the
    // whole service for the GROUP BY.
    let plan: Vec<String> = f
        .state
        .db_call(|c| {
            let mut stmt = c.prepare(
                "EXPLAIN QUERY PLAN SELECT service, kind, fkey, ryear, min(rank), gid, item_id, count(*)
                 FROM service_copies WHERE service = 0 GROUP BY service, kind, fkey, ryear",
            )?;
            let rows = stmt.query_map([], |r| r.get::<_, String>(3))?;
            Ok(rows.collect::<Result<_, _>>()?)
        })
        .await
        .unwrap();
    assert!(
        !plan.iter().any(|p| p.contains("TEMP B-TREE")),
        "the grouping sorts: {plan:?}"
    );

    // Every order, direction and depth a grid can ask for, the language
    // scopes, and the same again with English-only on and in parental hide
    // mode with item locks.
    let shapes = shapes();
    for (name, cmd, args, want) in &shapes {
        let (got, took) = f.timed(cmd, args.clone()).await;
        let budget = budget(cmd);
        check(name, took, budget);
        check_total(name, &got, *want);
    }

    f.call("settings.update", &json!({"patch": {"englishOnly": true}}))
        .await;
    for (name, cmd, args, _) in &shapes {
        let (_, took) = f.timed(cmd, args.clone()).await;
        check(&format!("english-only {name}"), took, budget(cmd));
    }
    f.call("settings.update", &json!({"patch": {"englishOnly": false}}))
        .await;

    f.call("parental.setPin", &json!({"newPin": "2468"})).await;
    let status = f.call("parental.status", &Value::Null).await;
    assert_eq!(status["mode"], "hide", "hide mode is on with a PIN");
    for n in 0..LOCKED_ITEMS {
        // Spread over the shared titles, so the locks also displace copies.
        f.call(
            "parental.setLocked",
            &json!({"target": {"sourceId": "a", "contentType": "movie", "kind": "item", "targetId": format!("a{}", n * 14), "name": "Locked"}, "locked": true}),
        )
        .await;
    }
    for (name, cmd, args, _) in &shapes {
        let (_, took) = f.timed(cmd, args.clone()).await;
        check(&format!("hide mode {name}"), took, budget(cmd));
    }
    let (list, took) = f.timed("services.list", json!(null)).await;
    check("hide mode services.list", took, SUMMARY_BUDGET);
    // A lock on a title with a copy in `b` only leaves `a`'s copy out.
    assert_eq!(
        list[0]["movies"].as_i64().unwrap() + list[0]["series"].as_i64().unwrap(),
        TITLES as i64,
        "every locked title is shared, so it keeps `b`'s copy"
    );

    assert!(over.is_empty(), "over budget: {over:?}");
}

/// Item locks of the hide-mode pass: as many as the reviewers timed.
const LOCKED_ITEMS: usize = 300;

/// The budget of a command.
fn budget(cmd: &str) -> Duration {
    if cmd == "services.titles" {
        PAGE_BUDGET
    } else {
        SUMMARY_BUDGET
    }
}

/// The `total` a page must report, when the shape pins one.
#[track_caller]
fn check_total(name: &str, got: &Value, want: Option<i64>) {
    if let Some(want) = want {
        assert_eq!(got["total"].as_i64(), Some(want), "total of {name}");
        assert!(
            !got["items"].as_array().unwrap().is_empty(),
            "{name} returned a page"
        );
    }
}

/// `(name, command, arguments, total)` of every timed shape.
fn shapes() -> Vec<(String, &'static str, Value, Option<i64>)> {
    let all = Some(TITLES as i64);
    let rated = Some((0..TITLES).filter(|n| rating(*n).is_some()).count() as i64);
    let mut v: Vec<(String, &'static str, Value, Option<i64>)> = Vec::new();
    for (sort, total) in [
        ("added", all),
        ("rating", rated),
        ("year", all),
        ("name", all),
    ] {
        for dir in ["desc", "asc"] {
            for offset in [0, 30_000, 49_960] {
                // A rating sort holds fewer titles; its last page is earlier.
                let offset = offset.min(total.unwrap() - 40);
                v.push((
                    format!("titles {sort} {dir} offset {offset}"),
                    "services.titles",
                    json!({"service": "netflix", "sort": sort, "dir": dir, "offset": offset}),
                    total,
                ));
            }
        }
    }
    for (name, args) in [
        (
            "lang en offset 30000",
            json!({"lang": "en", "offset": 30_000}),
        ),
        (
            "lang multisub offset 3000",
            json!({"lang": "multisub", "offset": 3_000}),
        ),
        (
            "series offset 9000",
            json!({"kind": "series", "offset": 9_000}),
        ),
        (
            "kids offset 5000",
            json!({"facet": "kids", "offset": 5_000}),
        ),
        (
            "uhd by name offset 5000",
            json!({"facet": "uhd", "sort": "name", "offset": 5_000}),
        ),
        (
            "backdrops offset 10000",
            json!({"withBackdrop": true, "offset": 10_000}),
        ),
        (
            "search by name",
            json!({"search": "silver harbor", "sort": "name"}),
        ),
        (
            "years 2000-2010 by year",
            json!({"yearFrom": 2000, "yearTo": 2010, "sort": "year", "dir": "asc", "offset": 5_000}),
        ),
    ] {
        let mut args = args;
        args["service"] = json!("netflix");
        v.push((format!("titles {name}"), "services.titles", args, None));
    }
    for (name, args) in [
        ("rows", json!({"service": "netflix"})),
        (
            "rows movies en",
            json!({"service": "netflix", "kind": "movie", "lang": "en"}),
        ),
        ("list", json!(null)),
    ] {
        let cmd = if name == "list" {
            "services.list"
        } else {
            "services.rows"
        };
        v.push((name.to_string(), cmd, args, None));
    }
    v
}
