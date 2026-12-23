//! `services.*` through the full router, on a two-source catalog written
//! with direct SQL: membership (hidden and left-out groups, look-alikes),
//! language scopes and the English-only setting, parental hide mode,
//! de-duplication inside one source and across sources with the year rule
//! both ways, every sort paged without overlap or gap, `withBackdrop`,
//! search, year bounds, the rows a tab shows, the summary list, the groups
//! sheet, continue watching and My List membership, an index left stale
//! by catalog writes it did not see, and a removed source. A second
//! catalog pins the provider title and group shapes a real library showed
//! (service prefixes with a plus, origin tags, tags after a dash year,
//! region-coded foreign groups, `MAX` live groups), with invented titles.
//! Small catalogs after it pin the review findings: short capital titles
//! before a dash year, groups named in their own language, origin tags that
//! keep national versions apart, title years before provider years, linear
//! channels, left-out groups that follow their source, item locks set after
//! indexing, and one snapshot per answer while imports commit.

use iptv_core::catalog::language::is_non_english;
use iptv_core::error::{RpcError, RpcErrorCode};
use iptv_core::model::ContentType;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::{AppState, BroadcastSink};
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::HashSet;
use std::sync::Arc;

struct App {
    state: Arc<AppState>,
    router: RpcRouter,
    _dir: tempfile::TempDir,
}

/// `(source, type, category id, name, position, hidden)`.
const CATEGORIES: &[(&str, &str, &str, &str, i64, bool)] = &[
    ("s1", "movie", "c_nf", "NETFLIX MOVIES", 0, false),
    ("s1", "movie", "c_nf4k", "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ", 1, false),
    ("s1", "movie", "c_fr", "[FR] NETFLIX", 2, false),
    ("s1", "movie", "c_kids", "NETFLIX KIDS", 3, false),
    ("s1", "movie", "c_hidden", "NETFLIX DOCU-MOVIES", 4, true),
    ("s1", "movie", "c_excl", "NETFLIX STAND-UP COMEDY", 5, false),
    ("s1", "movie", "c_xxx", "NETFLIX XXX", 6, false),
    ("s1", "movie", "c_anime", "NETFLIX ANIME", 7, false),
    ("s1", "movie", "c_pp", "PARAMOUNT PICTURES", 8, false),
    ("s1", "movie", "c_dis", "DISNEY+ MOVIES", 9, false),
    ("s1", "movie", "c_marvel", "MARVEL MOVIES", 10, false),
    ("s1", "series", "c_nfs", "NETFLIX SERIES", 0, false),
    ("s1", "series", "c_hulu", "SRS - HULU [EN]", 1, false),
    ("s1", "live", "c_live", "US| NETFLIX ON AIR ᴿᴬᵂ", 0, false),
    ("s1", "live", "c_roku", "US| ROKU ᴿᴬᵂ", 1, false),
    ("s2", "movie", "d_nf", "NETFLIX MOVIES", 0, false),
    (
        "s2",
        "movie",
        "d_multi",
        "VOD - NETFLIX [MULTISUB]",
        1,
        false,
    ),
];

/// One catalog row.
struct It {
    src: &'static str,
    ct: &'static str,
    cat: &'static str,
    id: String,
    title: String,
    year: Option<i64>,
    rating: Option<f64>,
    added: Option<String>,
    backdrop: bool,
}

fn it(src: &'static str, ct: &'static str, cat: &'static str, id: &str, title: &str) -> It {
    It {
        src,
        ct,
        cat,
        id: id.into(),
        title: title.into(),
        year: None,
        rating: None,
        added: None,
        backdrop: false,
    }
}

impl It {
    fn year(mut self, y: i64) -> Self {
        self.year = Some(y);
        self
    }
    fn rating(mut self, r: f64) -> Self {
        self.rating = Some(r);
        self
    }
    fn added(mut self, a: &str) -> Self {
        self.added = Some(a.into());
        self
    }
    fn backdrop(mut self) -> Self {
        self.backdrop = true;
        self
    }
}

/// Invented titles. Netflix movies of `s1`: "Title A01".."Title A12"
/// (2020 for 1-10, 2021 for 11-12; rated but A12; backdrops on 1-3).
fn items() -> Vec<It> {
    let mut v = Vec::new();
    for n in 1..=12 {
        let mut i = it(
            "s1",
            "movie",
            "c_nf",
            &format!("a{n:02}"),
            &format!("Title A{n:02}"),
        )
        .year(if n <= 10 { 2020 } else { 2021 })
        .added(&format!("2025-01-{n:02}T00:00:00Z"));
        if n <= 11 {
            i = i.rating(5.0 + n as f64 * 0.3);
        }
        if n <= 3 {
            i = i.backdrop();
        }
        v.push(i);
    }
    v.push(
        it("s1", "movie", "c_nf", "lw", "Lone Wolf")
            .year(2019)
            .rating(7.0)
            .added("2024-12-01T00:00:00Z"),
    );
    v.push(
        it("s1", "movie", "c_nf", "tp", "Twin Peak")
            .year(2001)
            .rating(6.0)
            .added("2024-11-01T00:00:00Z"),
    );
    // The 4K twin of A01 inside the same source, and a 4K-only title.
    v.push(
        it("s1", "movie", "c_nf4k", "k1", "Title A01")
            .year(2020)
            .rating(8.8)
            .added("2025-02-01T00:00:00Z")
            .backdrop(),
    );
    v.push(
        it("s1", "movie", "c_nf4k", "k2", "Solo Ultra")
            .year(2022)
            .rating(7.7)
            .added("2025-02-02T00:00:00Z"),
    );
    v.push(it("s1", "movie", "c_fr", "f1", "FR - Le Film").year(2020));
    v.push(it("s1", "movie", "c_fr", "f2", "FR - La Nuit").year(2020));
    for n in 1..=6 {
        v.push(
            it(
                "s1",
                "movie",
                "c_kids",
                &format!("kid{n}"),
                &format!("Kid Show {n}"),
            )
            .year(2018)
            .added(&format!("2023-01-0{n}T00:00:00Z")),
        );
    }
    v.push(it("s1", "movie", "c_hidden", "h1", "Hidden Doc").year(2020));
    v.push(it("s1", "movie", "c_excl", "x1", "Stand Joke").year(2020));
    v.push(it("s1", "movie", "c_xxx", "ad1", "Adult Thing").year(2020));
    v.push(it("s1", "movie", "c_anime", "an1", "Anime Locked").year(2020));
    v.push(it("s1", "movie", "c_pp", "p1", "Studio Film").year(2020));
    v.push(it("s1", "movie", "c_dis", "d1", "Mouse One").year(2010));
    v.push(it("s1", "movie", "c_dis", "d2", "Mouse Two").year(2011));
    v.push(it("s1", "movie", "c_marvel", "mv1", "Hero Team").year(2012));
    v.push(
        it("s1", "series", "c_nfs", "ss1", "Series S1")
            .year(2019)
            .rating(8.0)
            .added("2025-04-01T00:00:00Z"),
    );
    v.push(
        it("s1", "series", "c_nfs", "ss2", "Series S2")
            .year(2020)
            .rating(8.1)
            .added("2025-04-02T00:00:00Z"),
    );
    for n in 1..=3 {
        v.push(
            it(
                "s1",
                "series",
                "c_hulu",
                &format!("hs{n}"),
                &format!("Hulu Show {n}"),
            )
            .year(2015),
        );
    }
    for n in 1..=3 {
        v.push(it(
            "s1",
            "live",
            "c_live",
            &format!("ch{n}"),
            &format!("Channel {n}"),
        ));
    }
    for n in 1..=2 {
        v.push(it(
            "s1",
            "live",
            "c_roku",
            &format!("rk{n}"),
            &format!("Roku {n}"),
        ));
    }
    // Source two: copies and twins of source one's titles.
    v.push(
        it("s2", "movie", "d_nf", "b3", "Title A03")
            .year(2020)
            .rating(7.0)
            .added("2025-03-01T00:00:00Z"),
    );
    v.push(it("s2", "movie", "d_nf", "blw", "Lone Wolf"));
    v.push(it("s2", "movie", "d_nf", "btp1", "Twin Peak").year(2005));
    v.push(it("s2", "movie", "d_nf", "btp2", "Twin Peak"));
    v.push(it("s2", "movie", "d_multi", "u1", "Title A01").year(2020));
    v.push(it("s2", "movie", "d_multi", "u2", "Title A02").year(2020));
    v.push(it("s2", "movie", "d_multi", "u3", "Multi Only").year(2023));
    v
}

/// Distinct Netflix movies with every group feeding the tab and every
/// language: A01-A12, Lone Wolf, three Twin Peaks, Solo Ultra, two French,
/// six kids, Stand Joke, Adult Thing, Anime Locked, Multi Only.
const NETFLIX_MOVIES: i64 = 29;

async fn app() -> App {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(256);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    state
        .db_call(|c| {
            for (id, pos) in [("s1", 0), ("s2", 1)] {
                c.execute(
                    "INSERT INTO sources(id, kind, name, position, created_at, config_json)
                     VALUES (?1, 'xtream', ?1, ?2, CURRENT_TIMESTAMP, '{}')",
                    params![id, pos],
                )?;
            }
            for (src, ct, id, name, pos, hidden) in CATEGORIES {
                c.execute(
                    "INSERT INTO categories(source_id, content_type, category_id, name, position, hidden)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                    params![src, ct, id, name, pos, hidden],
                )?;
            }
            insert_items(c, &items())?;
            for (src, ct) in [
                ("s1", ContentType::Movie),
                ("s1", ContentType::Series),
                ("s1", ContentType::Live),
                ("s2", ContentType::Movie),
            ] {
                iptv_core::catalog::recount_categories(c, src, ct)?;
            }
            Ok(())
        })
        .await
        .unwrap();
    App {
        state,
        router: build_router(),
        _dir: dir,
    }
}

/// Inserts rows the way the catalog writer leaves them: with the stored
/// English-only verdict of title and category name.
fn insert_items(c: &rusqlite::Connection, rows: &[It]) -> iptv_core::CoreResult<()> {
    let mut ins = c.prepare(
        "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, rating, added, backdrop_url, position, non_english)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
    )?;
    for (pos, i) in rows.iter().enumerate() {
        let cat = CATEGORIES
            .iter()
            .find(|c| c.0 == i.src && c.1 == i.ct && c.2 == i.cat)
            .map(|c| c.3)
            .expect("category of the row");
        ins.execute(params![
            i.src,
            i.ct,
            i.id,
            i.cat,
            i.title,
            i.year,
            i.rating,
            i.added,
            i.backdrop.then_some("http://127.0.0.1:9/backdrop.jpg"),
            pos as i64,
            is_non_english(&i.title, Some(cat)),
        ])?;
    }
    Ok(())
}

impl App {
    async fn call(&self, cmd: &str, args: Value) -> Value {
        self.router
            .dispatch(self.state.clone(), cmd, args.clone())
            .await
            .unwrap_or_else(|e| panic!("{cmd} {args} failed: {} {:?}", e.message, e.code))
    }

    async fn err(&self, cmd: &str, args: Value) -> RpcError {
        match self
            .router
            .dispatch(self.state.clone(), cmd, args.clone())
            .await
        {
            Ok(v) => panic!("{cmd} {args} should fail, got {v}"),
            Err(e) => e,
        }
    }

    async fn settings(&self, patch: Value) {
        self.call("settings.update", json!({ "patch": patch }))
            .await;
    }

    async fn sql(&self, sql: &'static str) {
        self.state
            .db_call(move |c| {
                c.execute_batch(sql)?;
                Ok(())
            })
            .await
            .unwrap();
    }

    /// `services.titles`: the shown copies as `source/item`, and `total`.
    async fn titles(&self, args: Value) -> (Vec<String>, i64) {
        let page = self.call("services.titles", args).await;
        (refs(&page), page["total"].as_i64().unwrap())
    }

    /// Every title of a scope, in one page.
    async fn all(&self, mut args: Value) -> Vec<String> {
        args["limit"] = json!(200);
        let (ids, total) = self.titles(args).await;
        assert_eq!(ids.len() as i64, total, "one page holds the scope");
        ids
    }

    async fn list(&self) -> Vec<Value> {
        self.call("services.list", Value::Null)
            .await
            .as_array()
            .unwrap()
            .clone()
    }

    async fn summary(&self, id: &str) -> Option<Value> {
        self.list().await.into_iter().find(|s| s["id"] == id)
    }

    async fn row_ids(&self, args: Value) -> Vec<(String, i64)> {
        self.call("services.rows", args)
            .await
            .as_array()
            .unwrap()
            .iter()
            .map(|r| {
                (
                    r["id"].as_str().unwrap().to_string(),
                    r["count"].as_i64().unwrap(),
                )
            })
            .collect()
    }
}

fn refs(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| {
            let r = &t["item"]["ref"];
            format!(
                "{}/{}",
                r["sourceId"].as_str().unwrap(),
                r["itemId"].as_str().unwrap()
            )
        })
        .collect()
}

fn rf(source: &str, ct: &str, id: &str) -> Value {
    json!({"sourceId": source, "contentType": ct, "itemId": id})
}

fn netflix_movies() -> Value {
    json!({"service": "netflix", "kind": "movie"})
}

fn with(mut base: Value, extra: Value) -> Value {
    for (k, v) in extra.as_object().unwrap() {
        base[k] = v.clone();
    }
    base
}

#[tokio::test]
async fn list_orders_services_by_titles_and_counts_them() {
    let a = app().await;
    let list = a.list().await;
    let ids: Vec<&str> = list.iter().map(|s| s["id"].as_str().unwrap()).collect();
    // Disney+ and Hulu both have three titles: service order breaks the tie.
    // PARAMOUNT PICTURES is a studio, US| ROKU another service: no tab.
    assert_eq!(ids, ["netflix", "disney-plus", "hulu"]);
    let nf = &list[0];
    assert_eq!(nf["movies"], NETFLIX_MOVIES);
    assert_eq!(nf["series"], 2);
    assert_eq!(nf["liveChannels"], 3);
    // Seven movie groups of s1 (the hidden one not counted), two of s2,
    // one series group, one live group.
    assert_eq!(nf["groups"], 11);
    assert_eq!(list[1]["movies"], 3);
    assert_eq!(list[1]["series"], 0);
    assert_eq!(list[2]["series"], 3);
    assert_eq!(list[2]["movies"], 0);
}

#[tokio::test]
async fn groups_lists_every_matched_group_with_flags_in_order() {
    let a = app().await;
    a.settings(json!({"streaming": {"excludedGroups": ["s1|movie|c_excl"]}}))
        .await;
    let groups = a
        .call("services.groups", json!({"service": "netflix"}))
        .await;
    let groups = groups.as_array().unwrap();
    let ids: Vec<&str> = groups
        .iter()
        .map(|g| g["categoryId"].as_str().unwrap())
        .collect();
    // Series, then movies by source order and position, then live.
    assert_eq!(
        ids,
        [
            "c_nfs", "c_nf", "c_nf4k", "c_fr", "c_kids", "c_hidden", "c_excl", "c_xxx", "c_anime",
            "d_nf", "d_multi", "c_live"
        ]
    );
    let get = |id: &str| groups.iter().find(|g| g["categoryId"] == id).unwrap();
    assert_eq!(get("c_hidden")["hidden"], true);
    assert_eq!(get("c_hidden")["excluded"], false);
    assert_eq!(get("c_excl")["excluded"], true);
    assert_eq!(get("c_excl")["hidden"], false);
    assert_eq!(get("c_excl")["facets"], json!(["stand-up"]));
    assert_eq!(get("c_nf4k")["facets"], json!(["uhd"]));
    assert_eq!(get("c_nf4k")["name"], "NETFLIX MOVIES ⁴ᴷ ³⁸⁴⁰ᴾ");
    assert_eq!(get("c_fr")["lang"], "fr");
    assert_eq!(get("d_multi")["lang"], "multisub");
    assert!(get("c_nf").get("lang").is_none(), "no language: no key");
    assert_eq!(get("c_nf")["itemCount"], 14);
    assert_eq!(get("c_live")["contentType"], "live");
    assert_eq!(get("c_live")["itemCount"], 3);
    assert_eq!(get("d_nf")["sourceId"], "s2");

    let disney = a
        .call("services.groups", json!({"service": "disney-plus"}))
        .await;
    let ids: Vec<&str> = disney
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["categoryId"].as_str().unwrap())
        .collect();
    assert_eq!(ids, ["c_dis", "c_marvel"]);
    assert_eq!(disney[1]["facets"], json!(["marvel"]));
    for service in ["paramount-plus", "peacock", "viaplay"] {
        let g = a
            .call("services.groups", json!({ "service": service }))
            .await;
        assert_eq!(g, json!([]), "{service}");
    }
}

#[tokio::test]
async fn english_only_and_language_scopes() {
    let a = app().await;
    // English-only off (the default): every language.
    let (ids, total) = a.titles(netflix_movies()).await;
    assert_eq!(total, NETFLIX_MOVIES);
    assert!(ids.contains(&"s1/f1".to_string()));
    // On: the French titles leave, multi-subtitle ones stay.
    a.settings(json!({"englishOnly": true})).await;
    let all = a.all(netflix_movies()).await;
    assert_eq!(all.len() as i64, NETFLIX_MOVIES - 2);
    assert!(!all.iter().any(|i| i == "s1/f1" || i == "s1/f2"));
    assert!(all.contains(&"s2/u3".to_string()));
    assert_eq!(
        a.summary("netflix").await.unwrap()["movies"],
        NETFLIX_MOVIES - 2
    );
    // 'all' overrides the setting.
    let (_, total) = a
        .titles(with(netflix_movies(), json!({"lang": "all"})))
        .await;
    assert_eq!(total, NETFLIX_MOVIES);
    a.settings(json!({"englishOnly": false})).await;
    // 'en' applies the English-only rule whatever the setting.
    let (_, total) = a
        .titles(with(netflix_movies(), json!({"lang": "en"})))
        .await;
    assert_eq!(total, NETFLIX_MOVIES - 2);
    // A group language: only its groups, and the shown copy is theirs.
    let fr = a.all(with(netflix_movies(), json!({"lang": "fr"}))).await;
    assert_eq!(fr.len(), 2);
    assert!(fr.iter().all(|i| i == "s1/f1" || i == "s1/f2"));
    let multi = a
        .all(with(
            netflix_movies(),
            json!({"lang": "multisub", "sort": "name"}),
        ))
        .await;
    assert_eq!(multi, ["s2/u3", "s2/u1", "s2/u2"]);
    let (ids, total) = a
        .titles(with(netflix_movies(), json!({"lang": "de"})))
        .await;
    assert!(ids.is_empty());
    assert_eq!(total, 0);
    // Rows follow the same scope.
    let rows = a.row_ids(json!({"service": "netflix", "lang": "fr"})).await;
    assert_eq!(rows, [("new".to_string(), 2)]);
}

#[tokio::test]
async fn left_out_and_hidden_groups_never_feed_a_tab() {
    let a = app().await;
    let all = a.all(netflix_movies()).await;
    assert!(!all.contains(&"s1/h1".to_string()), "hidden group");
    assert!(all.contains(&"s1/x1".to_string()));
    a.settings(json!({"streaming": {"excludedGroups": [" s1|movie|c_excl ", "s1|movie|c_excl"]}}))
        .await;
    let all = a.all(netflix_movies()).await;
    assert!(!all.contains(&"s1/x1".to_string()), "left-out group");
    let nf = a.summary("netflix").await.unwrap();
    assert_eq!(nf["movies"], NETFLIX_MOVIES - 1);
    assert_eq!(nf["groups"], 10);
    // Hiding a group in Movies takes it out of the tab too.
    a.call(
        "catalog.setCategoryHidden",
        json!({"sourceId": "s1", "contentType": "movie", "categoryId": "c_kids", "hidden": true}),
    )
    .await;
    let all = a.all(netflix_movies()).await;
    assert!(!all.iter().any(|i| i.starts_with("s1/kid")));
    let rows = a.row_ids(json!({"service": "netflix"})).await;
    assert!(!rows.iter().any(|r| r.0 == "facet-kids"), "{rows:?}");
    // Leaving every group out drops the tab.
    a.settings(json!({"streaming": {"excludedGroups": ["s1|movie|c_dis", "s1|movie|c_marvel"]}}))
        .await;
    assert!(a.summary("disney-plus").await.is_none());
    let (ids, total) = a.titles(json!({"service": "disney-plus"})).await;
    assert!(ids.is_empty());
    assert_eq!(total, 0);
    assert_eq!(a.row_ids(json!({"service": "disney-plus"})).await, []);
}

#[tokio::test]
async fn parental_hide_mode_leaves_out_locks_and_adult_groups() {
    let a = app().await;
    a.call("parental.setPin", json!({"newPin": "2468"})).await;
    let status = a.call("parental.status", Value::Null).await;
    assert_eq!(status["mode"], "hide");
    assert_eq!(status["autoAdult"], true);
    for (ct, kind, target) in [("movie", "category", "c_anime"), ("movie", "item", "a05")] {
        a.call(
            "parental.setLocked",
            json!({"target": {"sourceId": "s1", "contentType": ct, "kind": kind, "targetId": target, "name": "Lock"}, "locked": true}),
        )
        .await;
    }
    let all = a.all(netflix_movies()).await;
    for gone in ["s1/an1", "s1/ad1", "s1/a05"] {
        assert!(!all.contains(&gone.to_string()), "{gone} is hidden");
    }
    assert_eq!(all.len() as i64, NETFLIX_MOVIES - 3);
    let nf = a.summary("netflix").await.unwrap();
    assert_eq!(nf["movies"], NETFLIX_MOVIES - 3);
    assert_eq!(nf["groups"], 9);
    let groups = a
        .call("services.groups", json!({"service": "netflix"}))
        .await;
    let ids: Vec<&str> = groups
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["categoryId"].as_str().unwrap())
        .collect();
    assert!(
        !ids.contains(&"c_anime") && !ids.contains(&"c_xxx"),
        "{ids:?}"
    );
    // The same lock on a twin in another source hides only that source's row.
    let (ids, _) = a
        .titles(with(netflix_movies(), json!({"search": "title a05"})))
        .await;
    assert!(ids.is_empty());
    // Without auto-adult only the explicit locks stay out.
    a.call(
        "parental.configure",
        json!({"pin": "2468", "autoAdult": false}),
    )
    .await;
    let all = a.all(netflix_movies()).await;
    assert!(all.contains(&"s1/ad1".to_string()));
    assert_eq!(all.len() as i64, NETFLIX_MOVIES - 2);
    // Ask mode filters nothing.
    a.call("parental.configure", json!({"pin": "2468", "mode": "ask"}))
        .await;
    assert_eq!(a.all(netflix_movies()).await.len() as i64, NETFLIX_MOVIES);
}

#[tokio::test]
async fn duplicates_collapse_inside_one_source_and_across_sources() {
    let a = app().await;
    let page = a
        .call(
            "services.titles",
            with(netflix_movies(), json!({"search": "title a01"})),
        )
        .await;
    // Plain copy of s1 shown over its 4K twin and the s2 multi-subtitle copy.
    assert_eq!(refs(&page), ["s1/a01"]);
    assert_eq!(page["total"], 1);
    assert_eq!(page["items"][0]["copies"], 3);
    assert_eq!(page["items"][0]["facets"], json!([]));
    // The 4K scope shows the 4K copies, each its own scope's only copy.
    let page = a
        .call(
            "services.titles",
            with(netflix_movies(), json!({"facet": "uhd", "sort": "name"})),
        )
        .await;
    assert_eq!(refs(&page), ["s1/k2", "s1/k1"]);
    assert_eq!(page["items"][1]["copies"], 1);
    assert_eq!(page["items"][1]["facets"], json!(["uhd"]));
    // Equal copies in two sources: source order decides, and follows a reorder.
    let (ids, _) = a
        .titles(with(netflix_movies(), json!({"search": "title a03"})))
        .await;
    assert_eq!(ids, ["s1/a03"]);
    a.call("sources.reorder", json!({"ids": ["s2", "s1"]}))
        .await;
    let page = a
        .call(
            "services.titles",
            with(netflix_movies(), json!({"search": "title a03"})),
        )
        .await;
    assert_eq!(refs(&page), ["s2/b3"]);
    assert_eq!(page["items"][0]["copies"], 2);
    // The item is what catalog.movies returns for it, with the tab's name
    // and the resolved year (the row was written with no base title).
    let cat = a
        .call(
            "catalog.movies",
            json!({"sourceId": "s2", "categoryId": "d_nf", "query": {"limit": 10}}),
        )
        .await;
    let mut same = cat["items"]
        .as_array()
        .unwrap()
        .iter()
        .find(|i| i["ref"]["itemId"] == "b3")
        .unwrap()
        .clone();
    assert!(same.get("titleBase").is_none());
    same["titleBase"] = json!("Title A03");
    assert_eq!(same["year"], 2020);
    assert_eq!(page["items"][0]["item"], same);
}

#[tokio::test]
async fn a_copy_without_a_year_joins_only_a_title_with_one_year() {
    let a = app().await;
    // Lone Wolf: 2019 in s1 and no year in s2 -> one title.
    let page = a
        .call(
            "services.titles",
            with(netflix_movies(), json!({"search": "lone wolf"})),
        )
        .await;
    assert_eq!(refs(&page), ["s1/lw"]);
    assert_eq!(page["items"][0]["copies"], 2);
    assert_eq!(page["items"][0]["item"]["year"], 2019);
    // Twin Peak: 2001 and 2005 -> the copy without a year stays its own.
    let all = a
        .all(with(
            netflix_movies(),
            json!({"search": "twin peak", "sort": "year"}),
        ))
        .await;
    assert_eq!(all, ["s2/btp1", "s1/tp", "s2/btp2"]);
    // The resolved year counts in year bounds: Lone Wolf's no-year copy is in 2019.
    let page = a
        .call(
            "services.titles",
            with(
                netflix_movies(),
                json!({"yearFrom": 2019, "yearTo": 2019, "lang": "multisub"}),
            ),
        )
        .await;
    assert_eq!(page["total"], 0);
    let (ids, total) = a
        .titles(with(
            netflix_movies(),
            json!({"yearFrom": 2019, "yearTo": 2019}),
        ))
        .await;
    assert_eq!((ids, total), (vec!["s1/lw".to_string()], 1));
}

/// Every title of a sort, paged with a page size that does not divide the
/// total, equals one big page: no overlap, no gap.
#[tokio::test]
async fn every_sort_pages_without_overlap_or_gap() {
    let a = app().await;
    for sort in ["added", "rating", "year", "name"] {
        for dir in [None, Some("asc"), Some("desc")] {
            let mut args = with(json!({"service": "netflix"}), json!({ "sort": sort }));
            if let Some(d) = dir {
                args["dir"] = json!(d);
            }
            let full = a.all(args.clone()).await;
            let mut paged = Vec::new();
            let mut offset = 0;
            loop {
                let (ids, total) = a
                    .titles(with(args.clone(), json!({"offset": offset, "limit": 4})))
                    .await;
                assert_eq!(total as usize, full.len(), "{sort} {dir:?} total");
                if ids.is_empty() {
                    break;
                }
                offset += ids.len();
                paged.extend(ids);
            }
            assert_eq!(paged, full, "{sort} {dir:?}");
            let unique: HashSet<&String> = paged.iter().collect();
            assert_eq!(unique.len(), paged.len(), "{sort} {dir:?} repeats a title");
        }
    }
    // Rating leaves unrated titles out; the others keep everything.
    let rated = a.all(json!({"service": "netflix", "sort": "rating"})).await;
    assert_eq!(rated.len(), 16);
    let by_rating = a
        .call(
            "services.titles",
            json!({"service": "netflix", "sort": "rating", "limit": 3}),
        )
        .await;
    // A11 is 8.3; Series S1 and A10 tie at 8.0 and the title key decides.
    assert_eq!(refs(&by_rating), ["s1/a11", "s1/ss2", "s1/ss1"]);
    let newest = a
        .call(
            "services.titles",
            json!({"service": "netflix", "kind": "movie", "limit": 3}),
        )
        .await;
    assert_eq!(refs(&newest), ["s1/k2", "s1/a12", "s1/a11"]);
    let oldest = a
        .call("services.titles", json!({"service": "netflix", "kind": "movie", "sort": "year", "dir": "asc", "limit": 2}))
        .await;
    assert_eq!(refs(&oldest), ["s1/tp", "s2/btp1"]);
    let names = a
        .call(
            "services.titles",
            json!({"service": "netflix", "sort": "name", "limit": 3}),
        )
        .await;
    // Names sort on the folded base title: "FR - La Nuit" sorts as "la nuit".
    assert_eq!(refs(&names), ["s1/ad1", "s1/an1", "s1/kid1"]);
    // Titles with no year come last in a year sort, both ways.
    let year_desc = a
        .all(json!({"service": "netflix", "kind": "movie", "sort": "year"}))
        .await;
    assert_eq!(year_desc.last().unwrap(), "s2/btp2");
    // Out-of-range paging clamps.
    let page = a
        .call(
            "services.titles",
            json!({"service": "netflix", "offset": -5, "limit": 999}),
        )
        .await;
    assert_eq!(page["offset"], 0);
    assert_eq!(page["limit"], 200);
    let page = a
        .call(
            "services.titles",
            json!({"service": "netflix", "offset": 500}),
        )
        .await;
    assert_eq!(page["items"], json!([]));
    assert_eq!(page["total"], NETFLIX_MOVIES + 2);
    assert_eq!(page["limit"], 40);
}

#[tokio::test]
async fn backdrop_search_and_year_filters() {
    let a = app().await;
    let with_backdrop = a
        .all(with(
            netflix_movies(),
            json!({"withBackdrop": true, "sort": "name"}),
        ))
        .await;
    // A01's shown copy is the plain one, which has a backdrop too.
    assert_eq!(with_backdrop, ["s1/a01", "s1/a02", "s1/a03"]);
    let words = a
        .all(with(
            netflix_movies(),
            json!({"search": "  A1 TITLE ", "sort": "name"}),
        ))
        .await;
    assert_eq!(words, ["s1/a10", "s1/a11", "s1/a12"]);
    let accents = a
        .all(with(netflix_movies(), json!({"search": "TÍTLE a02"})))
        .await;
    assert_eq!(accents, ["s1/a02"]);
    // Shorter than two characters: ignored.
    let (_, total) = a
        .titles(with(netflix_movies(), json!({"search": " a "})))
        .await;
    assert_eq!(total, NETFLIX_MOVIES);
    let (ids, total) = a
        .titles(with(netflix_movies(), json!({"search": "zzzz"})))
        .await;
    assert!(ids.is_empty());
    assert_eq!(total, 0);
    let recent = a
        .all(with(
            netflix_movies(),
            json!({"yearFrom": 2021, "sort": "year"}),
        ))
        .await;
    assert_eq!(recent, ["s2/u3", "s1/k2", "s1/a11", "s1/a12"]);
    let (_, total) = a
        .titles(with(netflix_movies(), json!({"yearTo": 2001})))
        .await;
    assert_eq!(total, 1, "no-year titles drop out of a bounded scope");
}

#[tokio::test]
async fn rows_follow_thresholds_and_display_order() {
    let a = app().await;
    let rows = a.row_ids(json!({"service": "netflix"})).await;
    assert_eq!(
        rows,
        [
            ("new".to_string(), NETFLIX_MOVIES + 2),
            ("top".to_string(), 16),
            ("new-series".to_string(), 2),
            ("new-movies".to_string(), NETFLIX_MOVIES),
            ("facet-kids".to_string(), 6),
            ("year-2020".to_string(), 16),
        ]
    );
    let full = a.call("services.rows", json!({"service": "netflix"})).await;
    assert_eq!(
        full[0],
        json!({"id": "new", "sort": "added", "count": NETFLIX_MOVIES + 2})
    );
    assert_eq!(full[1]["sort"], "rating");
    assert_eq!(full[2]["kind"], "series");
    assert_eq!(full[4]["facet"], "kids");
    assert_eq!(full[5]["year"], 2020);
    // A row's count is the total of its titles query.
    let (_, kids) = a
        .titles(json!({"service": "netflix", "facet": "kids"}))
        .await;
    assert_eq!(kids, 6);
    let (_, y2020) = a
        .titles(json!({"service": "netflix", "yearFrom": 2020, "yearTo": 2020}))
        .await;
    assert_eq!(y2020, 16);
    // With a kind: no per-kind rows, counts of that kind only.
    let movies = a
        .row_ids(json!({"service": "netflix", "kind": "movie"}))
        .await;
    assert_eq!(
        movies,
        [
            ("new".to_string(), NETFLIX_MOVIES),
            ("top".to_string(), 14),
            ("facet-kids".to_string(), 6),
            ("year-2020".to_string(), 15),
        ]
    );
    // A brand facet gets a row from one title; fewer than ten rated: no top.
    let disney = a.row_ids(json!({"service": "disney-plus"})).await;
    assert_eq!(
        disney,
        [("new".to_string(), 3), ("facet-marvel".to_string(), 1)]
    );
    assert_eq!(a.row_ids(json!({"service": "peacock"})).await, []);
}

#[tokio::test]
async fn continue_watching_and_my_list_keep_members_in_order() {
    let a = app().await;
    for (src, ct, id) in [
        ("s1", "movie", "a02"),
        ("s1", "series", "hs1"),
        ("s1", "movie", "h1"),
        ("s1", "movie", "x1"),
    ] {
        a.call(
            "positions.set",
            json!({"ref": rf(src, ct, id), "positionSeconds": 120, "durationSeconds": 3600}),
        )
        .await;
    }
    let cw = |v: Value| -> Vec<String> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|p| p["ref"]["itemId"].as_str().unwrap().to_string())
            .collect()
    };
    // Newest first, the hidden group's movie left out.
    let nf = a
        .call("services.continueWatching", json!({"service": "netflix"}))
        .await;
    assert_eq!(cw(nf), ["x1", "a02"]);
    let one = a
        .call(
            "services.continueWatching",
            json!({"service": "netflix", "limit": 1}),
        )
        .await;
    assert_eq!(cw(one), ["x1"]);
    let hulu = a
        .call("services.continueWatching", json!({"service": "hulu"}))
        .await;
    assert_eq!(cw(hulu), ["hs1"]);
    a.settings(json!({"streaming": {"excludedGroups": ["s1|movie|c_excl"]}}))
        .await;
    let nf = a
        .call("services.continueWatching", json!({"service": "netflix"}))
        .await;
    assert_eq!(cw(nf), ["a02"]);
    // Language scope is not applied: a French title still counts.
    a.settings(json!({"englishOnly": true})).await;
    a.call(
        "positions.set",
        json!({"ref": rf("s1", "movie", "f1"), "positionSeconds": 300}),
    )
    .await;
    let nf = a
        .call("services.continueWatching", json!({"service": "netflix"}))
        .await;
    assert_eq!(cw(nf), ["f1", "a02"]);

    for (src, ct, id) in [
        ("s1", "movie", "a03"),
        ("s1", "series", "hs2"),
        ("s1", "movie", "p1"),
    ] {
        a.call(
            "watchlist.toggle",
            json!({"ref": rf(src, ct, id), "snapshot": {"title": id, "contentType": ct}}),
        )
        .await;
    }
    assert_eq!(
        cw(a.call("services.myList", json!({"service": "netflix"}))
            .await),
        ["a03"]
    );
    assert_eq!(
        cw(a.call("services.myList", json!({"service": "hulu"})).await),
        ["hs2"]
    );
    assert_eq!(
        a.call("services.myList", json!({"service": "paramount-plus"}))
            .await,
        json!([])
    );
}

#[tokio::test]
async fn a_stale_index_is_repaired_before_the_answer() {
    let a = app().await;
    assert_eq!(
        a.summary("netflix").await.unwrap()["movies"],
        NETFLIX_MOVIES
    );
    // Catalog writes the index never saw, as an older build leaves them:
    // a new row (its trigger moves the catalog stamp), a renamed group and
    // a removed group's rows.
    a.sql(
        "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, position)
           VALUES ('s1', 'movie', 'new1', 'c_nf', 'Fresh Arrival', 2024, 99);
         UPDATE categories SET name = 'PEACOCK MOVIES' WHERE source_id = 's1' AND category_id = 'c_dis';
         DELETE FROM items WHERE source_id = 's1' AND category_id = 'c_kids';",
    )
    .await;
    let list = a.list().await;
    let get = |id: &str| list.iter().find(|s| s["id"] == id).cloned();
    assert_eq!(get("netflix").unwrap()["movies"], NETFLIX_MOVIES + 1 - 6);
    assert_eq!(get("peacock").unwrap()["movies"], 2);
    assert_eq!(get("disney-plus").unwrap()["movies"], 1);
    let (ids, _) = a
        .titles(with(netflix_movies(), json!({"search": "fresh"})))
        .await;
    assert_eq!(ids, ["s1/new1"]);
    // An index written by another version of the rules is rebuilt too.
    a.sql("UPDATE service_index_state SET version = version + 100;")
        .await;
    assert_eq!(a.summary("peacock").await.unwrap()["movies"], 2);
    let versions: i64 = a
        .state
        .db_call(|c| {
            Ok(c.query_row(
                "SELECT count(*) FROM service_index_state WHERE version <> ?1",
                [iptv_core::services::index::INDEX_VERSION],
                |r| r.get(0),
            )?)
        })
        .await
        .unwrap();
    assert_eq!(versions, 0);
}

#[tokio::test]
async fn a_removed_source_leaves_nothing_behind() {
    let a = app().await;
    assert_eq!(
        a.summary("netflix").await.unwrap()["movies"],
        NETFLIX_MOVIES
    );
    // As an older build removes it: the cascade alone.
    a.sql("DELETE FROM sources WHERE id = 's2';").await;
    let left: (i64, i64, i64) = a
        .state
        .db_call(|c| {
            Ok(c.query_row(
                "SELECT (SELECT count(*) FROM service_groups WHERE source_id = 's2'),
                        (SELECT count(*) FROM service_index_state WHERE source_id = 's2'),
                        (SELECT count(*) FROM service_copies WHERE gid NOT IN (SELECT gid FROM service_groups))",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )?)
        })
        .await
        .unwrap();
    assert_eq!(left, (0, 0, 0));
    // A01 lost a copy; Twin Peak 2005, the no-year Twin Peak and Multi Only went.
    let page = a
        .call(
            "services.titles",
            with(netflix_movies(), json!({"search": "title a01"})),
        )
        .await;
    assert_eq!(page["items"][0]["copies"], 2);
    assert_eq!(
        a.summary("netflix").await.unwrap()["movies"],
        NETFLIX_MOVIES - 3
    );
    let (ids, _) = a
        .titles(with(netflix_movies(), json!({"lang": "multisub"})))
        .await;
    assert!(ids.is_empty());
    // Removing the last source empties every list.
    a.call("sources.remove", json!({"id": "s1"})).await;
    assert_eq!(a.list().await, Vec::<Value>::new());
    let rows: i64 = a
        .state
        .db_call(|c| {
            Ok(c.query_row(
                "SELECT (SELECT count(*) FROM service_groups) + (SELECT count(*) FROM service_copies) + (SELECT count(*) FROM service_keys) + (SELECT count(*) FROM service_titles) + (SELECT count(*) FROM service_index_state)",
                [],
                |r| r.get(0),
            )?)
        })
        .await
        .unwrap();
    assert_eq!(rows, 0);
}

#[tokio::test]
async fn bad_arguments_are_invalid_with_a_reason() {
    let a = app().await;
    for (cmd, args) in [
        ("services.titles", json!({"service": "max"})),
        (
            "services.titles",
            json!({"service": "netflix", "facet": "horror"}),
        ),
        (
            "services.titles",
            json!({"service": "netflix", "kind": "live"}),
        ),
        (
            "services.titles",
            json!({"service": "netflix", "sort": "popular"}),
        ),
        (
            "services.titles",
            json!({"service": "netflix", "yearFrom": 1800}),
        ),
        (
            "services.titles",
            json!({"service": "netflix", "yearTo": 2200}),
        ),
        (
            "services.titles",
            json!({"service": "netflix", "yearFrom": 2020, "yearTo": 2010}),
        ),
        ("services.titles", json!({})),
        (
            "services.rows",
            json!({"service": "netflix", "kind": "radio"}),
        ),
        ("services.groups", json!({"service": "Netflix"})),
        ("services.myList", Value::Null),
        ("services.continueWatching", json!({"service": "hbo"})),
    ] {
        let e = a.err(cmd, args.clone()).await;
        assert_eq!(e.code, RpcErrorCode::Invalid, "{cmd} {args}");
        assert!(!e.message.is_empty());
    }
    let e = a
        .err(
            "services.titles",
            json!({"service": "netflix", "yearFrom": 2020, "yearTo": 2010}),
        )
        .await;
    assert!(e.message.contains("yearFrom"), "{}", e.message);
}

#[tokio::test]
async fn streaming_settings_normalize_validate_and_survive_a_backup() {
    let a = app().await;
    let defaults = a.call("settings.get", Value::Null).await["streaming"].clone();
    assert_eq!(
        defaults,
        json!({"enabled": true, "hidden": [], "order": [], "ident": true,
               "heroMotion": true, "trailerBanners": false, "excludedGroups": []})
    );
    // Unknown ids and repeats leave `hidden` and `order`; group keys are
    // trimmed, and empty or repeated ones dropped.
    a.settings(json!({"streaming": {
        "enabled": false,
        "hidden": ["hulu", "max", " netflix ", "hulu"],
        "order": ["viaplay", "Netflix", "netflix", "viaplay"],
        "ident": false,
        "heroMotion": false,
        "trailerBanners": true,
        "excludedGroups": [" s1|movie|c_kids ", "", "s1|movie|c_kids", "s2|movie|d_nf"]
    }}))
    .await;
    let want = json!({"enabled": false, "hidden": ["hulu", "netflix"], "order": ["viaplay", "netflix"],
        "ident": false, "heroMotion": false, "trailerBanners": true,
        "excludedGroups": ["s1|movie|c_kids", "s2|movie|d_nf"]});
    assert_eq!(a.call("settings.get", Value::Null).await["streaming"], want);
    // A patch merges into the object field by field.
    a.settings(json!({"streaming": {"ident": true}})).await;
    let mut merged = want.clone();
    merged["ident"] = json!(true);
    assert_eq!(
        a.call("settings.get", Value::Null).await["streaming"],
        merged
    );

    // Limits.
    let many: Vec<String> = (0..5001).map(|i| format!("s1|movie|g{i}")).collect();
    let e = a
        .err(
            "settings.update",
            json!({"patch": {"streaming": {"excludedGroups": many}}}),
        )
        .await;
    assert_eq!(e.code, RpcErrorCode::Invalid);
    assert!(e.message.contains("excludedGroups"), "{}", e.message);
    let long = format!("s1|movie|{}", "x".repeat(700));
    let e = a
        .err(
            "settings.update",
            json!({"patch": {"streaming": {"excludedGroups": [long]}}}),
        )
        .await;
    assert_eq!(e.code, RpcErrorCode::Invalid);
    let e = a
        .err(
            "settings.update",
            json!({"patch": {"streaming": {"hidden": "netflix"}}}),
        )
        .await;
    assert_eq!(e.code, RpcErrorCode::Invalid);
    assert_eq!(
        a.call("settings.get", Value::Null).await["streaming"],
        merged
    );

    // Exported, reset, imported: back as it was.
    let out = a.call("backup.export", json!({})).await;
    let backup = out["json"].as_str().unwrap().to_string();
    let manifest: Value = serde_json::from_str(&backup).unwrap();
    assert_eq!(manifest["settings"]["streaming"], merged);
    a.call("settings.reset", Value::Null).await;
    assert_eq!(
        a.call("settings.get", Value::Null).await["streaming"],
        defaults
    );
    let rep = a
        .call("backup.import", json!({"json": backup, "mode": "merge"}))
        .await;
    // The fixture's sources carry no connection details, so they are
    // skipped with a warning; settings restore regardless.
    assert_eq!(rep["imported"], 0, "{rep}");
    assert_eq!(
        a.call("settings.get", Value::Null).await["streaming"],
        merged
    );
}

// ---------------------------------------------------------------------------
// Provider shapes from the real-library probe, with invented titles
// ---------------------------------------------------------------------------

/// `(source, type, category id, name, position)`.
const SHAPE_CATEGORIES: &[(&str, &str, &str, &str, i64)] = &[
    ("p1", "movie", "g_en", "NETFLIX MOVIES", 0),
    ("p1", "movie", "g_ge", "[GE] NETFLIX", 1),
    ("p1", "movie", "g_sw", "[SW] NETFLIX", 2),
    ("p1", "movie", "g_qc", "QC - NETFLIX", 3),
    ("p1", "movie", "g_ptbr", "PT/BR NETFLIX", 4),
    ("p1", "movie", "g_multi", "VOD - NETFLIX [MULTISUB]", 5),
    ("p1", "live", "l_den", "EU | DENMARK MAX PPV", 0),
    ("p1", "live", "l_nl", "NL| MAX 24/7 ᴿᴬᵂ", 1),
    ("p1", "live", "l_usa", "AM | USA MAX PPV", 2),
    ("p1", "live", "l_mono", "UK| MONO MAX PPV", 3),
    ("p1", "live", "l_sky", "DE| 24/7 SKY MAX PPV 4K", 4),
    ("p2", "movie", "h_nf", "NETFLIX MOVIES", 0),
    ("p2", "movie", "h_dis", "DISNEY+ MOVIES", 1),
];

/// `(source, type, category, item id, raw title, stored base title)`. The
/// stored base, year (none) and English-only verdict (0) are what an
/// import under the old rules left; the answers must not read them.
const SHAPE_ITEMS: &[(&str, &str, &str, &str, &str, &str)] = &[
    (
        "p1",
        "movie",
        "g_en",
        "e1",
        "NF - Harbor Lights (2019) (US)",
        "Harbor Lights (US)",
    ),
    ("p1", "movie", "g_en", "f14", "EN| 14TH - 2026", "2026"),
    (
        "p1",
        "movie",
        "g_en",
        "fr1",
        "FR - Le Phare (2021)",
        "Le Phare",
    ),
    (
        "p1",
        "movie",
        "g_ge",
        "ge1",
        "GE| Harbor Lights",
        "GE| Harbor Lights",
    ),
    (
        "p1",
        "movie",
        "g_ge",
        "ge2",
        "GE| Nordlicht (2020)",
        "GE| Nordlicht",
    ),
    (
        "p1",
        "movie",
        "g_sw",
        "sw1",
        "SW| Quiet Coast - 2024",
        "SW| Quiet Coast - 2024",
    ),
    (
        "p1",
        "movie",
        "g_qc",
        "qc1",
        "QC - Quiet Coast (2024)",
        "Quiet Coast",
    ),
    (
        "p1",
        "movie",
        "g_ptbr",
        "pt1",
        "PT - Harbor Lights (2019)",
        "Harbor Lights",
    ),
    (
        "p1",
        "movie",
        "g_multi",
        "mu1",
        "Quiet Coast (2024)",
        "Quiet Coast",
    ),
    ("p1", "live", "l_den", "c1", "Max Event 1", ""),
    ("p1", "live", "l_nl", "c2", "Max Event 2", ""),
    ("p1", "live", "l_usa", "c3", "Max Event 3", ""),
    ("p1", "live", "l_mono", "c4", "Mono Max 1", ""),
    ("p1", "live", "l_sky", "c5", "Sky Max 1", ""),
    (
        "p2",
        "movie",
        "h_nf",
        "e2",
        "Harbor Lights - 2019 [MULTI-SUB]",
        "Harbor Lights - 2019",
    ),
    ("p2", "movie", "h_nf", "f14b", "14TH (2026)", "14TH"),
    (
        "p2",
        "movie",
        "h_dis",
        "d1",
        "D+ - Harbor Lights (2026)",
        "D+ - Harbor Lights",
    ),
    (
        "p2",
        "movie",
        "h_dis",
        "d2",
        "4K-D+ - Harbor Lights (2026)",
        "4K-D+ - Harbor Lights",
    ),
    (
        "p2",
        "movie",
        "h_dis",
        "d3",
        "A+ - Harbor Lights (2026)",
        "A+ - Harbor Lights",
    ),
    (
        "p2",
        "movie",
        "h_dis",
        "d4",
        "Harbor Lights (2026)",
        "Harbor Lights",
    ),
];

async fn shapes_app() -> App {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(256);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    state
        .db_call(|c| {
            for (id, pos) in [("p1", 0), ("p2", 1)] {
                c.execute(
                    "INSERT INTO sources(id, kind, name, position, created_at, config_json)
                     VALUES (?1, 'xtream', ?1, ?2, CURRENT_TIMESTAMP, '{}')",
                    params![id, pos],
                )?;
            }
            for (src, ct, id, name, pos) in SHAPE_CATEGORIES {
                c.execute(
                    "INSERT INTO categories(source_id, content_type, category_id, name, position)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![src, ct, id, name, pos],
                )?;
            }
            for (pos, (src, ct, cat, id, title, base)) in SHAPE_ITEMS.iter().enumerate() {
                c.execute(
                    "INSERT INTO items(source_id, content_type, item_id, category_id, title, title_base, position, non_english)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 0)",
                    params![
                        src,
                        ct,
                        id,
                        cat,
                        title,
                        Some(*base).filter(|b| !b.is_empty()),
                        pos as i64
                    ],
                )?;
            }
            for (src, ct) in [
                ("p1", ContentType::Movie),
                ("p1", ContentType::Live),
                ("p2", ContentType::Movie),
            ] {
                iptv_core::catalog::recount_categories(c, src, ct)?;
            }
            Ok(())
        })
        .await
        .unwrap();
    App {
        state,
        router: build_router(),
        _dir: dir,
    }
}

type Shown = (String, String, Option<i64>, i64);

/// `(source/item, titleBase, year, copies)` of every title of a page.
fn shown(page: &Value) -> Vec<Shown> {
    let ids = refs(page);
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .zip(ids)
        .map(|(t, id)| {
            (
                id,
                t["item"]["titleBase"].as_str().unwrap().to_string(),
                t["item"]["year"].as_i64(),
                t["copies"].as_i64().unwrap(),
            )
        })
        .collect()
}

fn s(id: &str, name: &str, year: Option<i64>, copies: i64) -> Shown {
    (id.into(), name.into(), year, copies)
}

#[tokio::test]
async fn decorated_and_plain_copies_are_one_title_with_the_clean_name() {
    let a = shapes_app().await;
    let page = a
        .call(
            "services.titles",
            json!({"service": "netflix", "lang": "all", "sort": "name", "limit": 50}),
        )
        .await;
    assert_eq!(
        shown(&page),
        [
            // "EN| 14TH - 2026" and "14TH (2026)": the token before the
            // year is the title.
            s("p1/f14", "14TH", Some(2026), 2),
            // An origin tag, a bracket tag after a dash year, a German copy
            // without a year (it takes the others' one year) and a
            // Brazilian copy: one title. The plain English copy is shown.
            s("p1/e1", "Harbor Lights", Some(2019), 4),
            s("p1/fr1", "Le Phare", Some(2021), 1),
            s("p1/ge2", "Nordlicht", Some(2020), 1),
            // Swedish, Quebec and multi-subtitle copies: the
            // multi-subtitle one is shown before the other languages.
            s("p1/mu1", "Quiet Coast", Some(2024), 3),
        ]
    );
    assert_eq!(page["total"], 5);
    // The raw title is unchanged; only the name and year are the tab's.
    assert_eq!(
        page["items"][1]["item"]["title"],
        "NF - Harbor Lights (2019) (US)"
    );

    // Service prefixes with a plus, from Disney+ and its 4K list.
    let page = a
        .call("services.titles", json!({"service": "disney-plus"}))
        .await;
    assert_eq!(shown(&page), [s("p2/d1", "Harbor Lights", Some(2026), 4)]);
}

#[tokio::test]
async fn continue_watching_and_my_list_show_the_clean_name() {
    let a = shapes_app().await;
    let raw_nf = "NF - Harbor Lights (2019) (US)";
    let raw_dis = "D+ - Harbor Lights (2026)";
    for (src, id, snapshot) in [
        ("p1", "e1", Some(raw_nf)),
        ("p2", "d1", Some(raw_dis)),
        // Saved without a snapshot.
        ("p2", "d2", None),
    ] {
        let mut args = json!({"ref": rf(src, "movie", id), "positionSeconds": 120});
        if let Some(title) = snapshot {
            args["snapshot"] = json!({"title": title, "contentType": "movie"});
        }
        a.call("positions.set", args).await;
    }
    for (src, id, title) in [("p1", "e1", raw_nf), ("p2", "d1", raw_dis)] {
        a.call(
            "watchlist.toggle",
            json!({"ref": rf(src, "movie", id), "snapshot": {"title": title, "contentType": "movie"}}),
        )
        .await;
    }
    // `(item, snapshot title)` of every entry.
    let named = |v: Value| -> Vec<(String, String)> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|e| {
                (
                    e["ref"]["itemId"].as_str().unwrap().to_string(),
                    e["snapshot"]["title"].as_str().unwrap().to_string(),
                )
            })
            .collect()
    };
    let pair = |id: &str, title: &str| (id.to_string(), title.to_string());

    // The names `services.titles` gives the same items.
    let nf_name = a
        .call(
            "services.titles",
            json!({"service": "netflix", "lang": "all", "search": "harbor"}),
        )
        .await["items"][0]["item"]["titleBase"]
        .clone();
    assert_eq!(nf_name, "Harbor Lights");
    let dis_name = a
        .call("services.titles", json!({"service": "disney-plus"}))
        .await["items"][0]["item"]["titleBase"]
        .clone();
    assert_eq!(dis_name, "Harbor Lights");

    let nf = a
        .call("services.continueWatching", json!({"service": "netflix"}))
        .await;
    assert_eq!(named(nf), [pair("e1", "Harbor Lights")]);
    let dis = a
        .call(
            "services.continueWatching",
            json!({"service": "disney-plus"}),
        )
        .await;
    // The entry saved without a snapshot is still there, named the same way.
    assert_eq!(
        named(dis),
        [pair("d2", "Harbor Lights"), pair("d1", "Harbor Lights")]
    );
    assert_eq!(
        named(
            a.call("services.myList", json!({"service": "netflix"}))
                .await
        ),
        [pair("e1", "Harbor Lights")]
    );
    assert_eq!(
        named(
            a.call("services.myList", json!({"service": "disney-plus"}))
                .await
        ),
        [pair("d1", "Harbor Lights")]
    );

    // The app-wide lists keep the titles as they were saved.
    let all = named(a.call("positions.continueWatching", json!({})).await);
    assert!(all.contains(&pair("e1", raw_nf)), "{all:?}");
    assert!(all.contains(&pair("d1", raw_dis)), "{all:?}");
    assert!(
        all.contains(&pair("d2", "4K-D+ - Harbor Lights (2026)")),
        "{all:?}"
    );
    let mut list = named(a.call("watchlist.list", json!({})).await);
    list.sort();
    assert_eq!(list, [pair("d1", raw_dis), pair("e1", raw_nf)]);
}

#[tokio::test]
async fn foreign_language_groups_leave_the_english_scope_as_a_whole() {
    let a = shapes_app().await;
    let groups = a
        .call("services.groups", json!({"service": "netflix"}))
        .await;
    let lang = |id: &str| {
        groups
            .as_array()
            .unwrap()
            .iter()
            .find(|g| g["categoryId"] == id)
            .unwrap()
            .get("lang")
            .cloned()
    };
    assert_eq!(lang("g_ge"), Some(json!("de")));
    assert_eq!(lang("g_sw"), Some(json!("sv")));
    assert_eq!(lang("g_qc"), Some(json!("fr-CA")));
    assert_eq!(lang("g_ptbr"), Some(json!("pt-BR")));
    assert_eq!(lang("g_multi"), Some(json!("multisub")));
    assert_eq!(lang("g_en"), None);

    // English scope: the [GE], [SW], QC and PT/BR groups are out, even for
    // untagged titles; the English group's French title is out by the
    // per-title rule read from the raw title (its stored verdict says 0).
    let page = a
        .call(
            "services.titles",
            json!({"service": "netflix", "lang": "en", "sort": "name"}),
        )
        .await;
    assert_eq!(
        shown(&page),
        [
            s("p1/f14", "14TH", Some(2026), 2),
            s("p1/e1", "Harbor Lights", Some(2019), 2),
            s("p1/mu1", "Quiet Coast", Some(2024), 1),
        ]
    );
    // The setting follows the same scope, in the list and the rows.
    a.settings(json!({"englishOnly": true})).await;
    let default = a.all(json!({"service": "netflix", "sort": "name"})).await;
    assert_eq!(default, ["p1/f14", "p1/e1", "p1/mu1"]);
    assert_eq!(a.summary("netflix").await.unwrap()["movies"], 3);
    assert_eq!(
        a.row_ids(json!({"service": "netflix"})).await,
        [("new".to_string(), 3)]
    );
    // 'all' and the group's own language take the German group back in.
    let all = a
        .all(json!({"service": "netflix", "lang": "all", "sort": "name"}))
        .await;
    assert!(all.contains(&"p1/ge2".to_string()), "{all:?}");
    let page = a
        .call(
            "services.titles",
            json!({"service": "netflix", "lang": "de", "sort": "name"}),
        )
        .await;
    assert_eq!(
        shown(&page),
        [
            s("p1/ge1", "Harbor Lights", Some(2019), 1),
            s("p1/ge2", "Nordlicht", Some(2020), 1),
        ]
    );
    let (ids, _) = a
        .titles(json!({"service": "netflix", "lang": "pt-BR"}))
        .await;
    assert_eq!(ids, ["p1/pt1"]);
    let (ids, _) = a
        .titles(json!({"service": "netflix", "lang": "fr-CA"}))
        .await;
    assert_eq!(ids, ["p1/qc1"]);
}

#[tokio::test]
async fn max_beside_a_country_name_is_an_hbo_max_live_group() {
    let a = shapes_app().await;
    let groups = a
        .call("services.groups", json!({"service": "hbo-max"}))
        .await;
    let ids: Vec<&str> = groups
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["categoryId"].as_str().unwrap())
        .collect();
    // Denmark, the Netherlands' round-the-clock list and the USA; the
    // MONO MAX and SKY MAX channels stay out.
    assert_eq!(ids, ["l_den", "l_nl", "l_usa"]);
}

// ---------------------------------------------------------------------------
// Review findings: title names, keys, languages, look-alikes, left-out
// groups, item locks and one snapshot per answer (invented titles)
// ---------------------------------------------------------------------------

/// `(source, type, category id, name, position)`.
type Cat = (&'static str, &'static str, &'static str, &'static str, i64);
/// `(source, type, category id, item id, raw title, provider year)`.
type Row = (
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    &'static str,
    Option<i64>,
);

/// A catalog of two sources, `s1` before `s2`, from the rows given.
async fn catalog_app(categories: &'static [Cat], rows: &'static [Row]) -> App {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(256);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    state
        .db_call(move |c| {
            for (id, pos) in [("s1", 0), ("s2", 1)] {
                c.execute(
                    "INSERT INTO sources(id, kind, name, position, created_at, config_json)
                     VALUES (?1, 'xtream', ?1, ?2, CURRENT_TIMESTAMP, '{}')",
                    params![id, pos],
                )?;
            }
            for (src, ct, id, name, pos) in categories {
                c.execute(
                    "INSERT INTO categories(source_id, content_type, category_id, name, position)
                     VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![src, ct, id, name, pos],
                )?;
            }
            for (pos, (src, ct, cat, id, title, year)) in rows.iter().enumerate() {
                let name = categories
                    .iter()
                    .find(|c| c.0 == *src && c.1 == *ct && c.2 == *cat)
                    .map(|c| c.3);
                c.execute(
                    "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, position, non_english)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    params![src, ct, id, cat, title, year, pos as i64, is_non_english(title, name)],
                )?;
            }
            for src in ["s1", "s2"] {
                for ct in [ContentType::Movie, ContentType::Series, ContentType::Live] {
                    iptv_core::catalog::recount_categories(c, src, ct)?;
                }
            }
            Ok(())
        })
        .await
        .unwrap();
    App {
        state,
        router: build_router(),
        _dir: dir,
    }
}

/// Every title of a service in name order, as `shown` gives them.
async fn by_name(a: &App, service: &str) -> Vec<Shown> {
    shown(
        &a.call(
            "services.titles",
            json!({"service": service, "lang": "all", "sort": "name", "limit": 200}),
        )
        .await,
    )
}

const SHORT_TITLE_CATS: &[Cat] = &[("s1", "movie", "nf", "NETFLIX MOVIES", 0)];
const SHORT_TITLE_ROWS: &[Row] = &[
    ("s1", "movie", "nf", "z1", "ZORB - 2021", None),
    ("s1", "movie", "nf", "q1", "QUAX - 2021", None),
    ("s1", "movie", "nf", "w1", "WELM - 2021", None),
    ("s1", "movie", "nf", "w2", "WELM (2021)", None),
    ("s1", "movie", "nf", "n1", "NF - 2093 (2024)", None),
];

#[tokio::test]
async fn short_capital_titles_before_a_dash_year_stay_apart() {
    let a = catalog_app(SHORT_TITLE_CATS, SHORT_TITLE_ROWS).await;
    // Three films, not one card called "2021"; the two shapes of WELM meet.
    assert_eq!(
        by_name(&a, "netflix").await,
        [
            s("s1/n1", "2093", Some(2024), 1),
            s("s1/q1", "QUAX", Some(2021), 1),
            s("s1/w1", "WELM", Some(2021), 2),
            s("s1/z1", "ZORB", Some(2021), 1),
        ]
    );
}

const WORD_LANGUAGE_CATS: &[Cat] = &[
    ("s1", "movie", "vp_is", "VIAPLAY ÍSLANDS KVIKMYNDIR", 0),
    ("s1", "movie", "vp_kids", "VIAPLAY ÍSLANDS KRAKKAR", 1),
    ("s1", "movie", "vp", "VIAPLAY MOVIES", 2),
    ("s1", "series", "vp_rod", "ÍSLANDS VIAPLAY RÖÐ", 0),
    ("s1", "movie", "nf_da", "DANSK NETFLIX", 3),
    ("s1", "movie", "nf_ta", "TAMIL NETFLIX", 4),
    ("s1", "movie", "nf", "NETFLIX MOVIES", 5),
];
const WORD_LANGUAGE_ROWS: &[Row] = &[
    (
        "s1",
        "movie",
        "vp_is",
        "i1",
        "Sólvík og Hrafnar",
        Some(2022),
    ),
    ("s1", "movie", "vp_kids", "i2", "Litli Hrafn", Some(2023)),
    ("s1", "movie", "vp", "e1", "Quillon Bay", Some(2021)),
    ("s1", "series", "vp_rod", "i3", "Fjörður", Some(2020)),
    ("s1", "movie", "nf_da", "d1", "Havnen", Some(2019)),
    ("s1", "movie", "nf_ta", "t1", "Kadal Kaatru", Some(2018)),
    ("s1", "movie", "nf", "e2", "Marlow House", Some(2017)),
];

#[tokio::test]
async fn groups_named_in_their_own_language_leave_the_english_scope() {
    let a = catalog_app(WORD_LANGUAGE_CATS, WORD_LANGUAGE_ROWS).await;
    let langs = |groups: Value| -> Vec<(String, Option<String>)> {
        groups
            .as_array()
            .unwrap()
            .iter()
            .map(|g| {
                (
                    g["categoryId"].as_str().unwrap().to_string(),
                    g["lang"].as_str().map(str::to_string),
                )
            })
            .collect()
    };
    let lang = |id: &str, l: Option<&str>| (id.to_string(), l.map(str::to_string));
    assert_eq!(
        langs(
            a.call("services.groups", json!({"service": "viaplay"}))
                .await
        ),
        [
            lang("vp_rod", Some("is")),
            lang("vp_is", Some("is")),
            lang("vp_kids", Some("is")),
            lang("vp", None),
        ]
    );
    assert_eq!(
        langs(
            a.call("services.groups", json!({"service": "netflix"}))
                .await
        ),
        [
            lang("nf_da", Some("da")),
            lang("nf_ta", Some("ta")),
            lang("nf", None)
        ]
    );
    // English-only: the Icelandic, Danish and Tamil groups are out as a
    // whole, in the titles, the tab list and the rows.
    a.settings(json!({"englishOnly": true})).await;
    assert_eq!(
        a.all(json!({"service": "viaplay"})).await,
        ["s1/e1"],
        "only the untagged Viaplay group"
    );
    assert_eq!(a.all(json!({"service": "netflix"})).await, ["s1/e2"]);
    let vp = a.summary("viaplay").await.unwrap();
    assert_eq!(
        (vp["movies"].clone(), vp["series"].clone()),
        (json!(1), json!(0))
    );
    assert_eq!(
        a.row_ids(json!({"service": "viaplay"})).await,
        [("new".to_string(), 1)]
    );
    // The group's own language takes it back.
    let mut is = a.all(json!({"service": "viaplay", "lang": "is"})).await;
    is.sort();
    assert_eq!(is, ["s1/i1", "s1/i2", "s1/i3"]);
}

const ORIGIN_CATS: &[Cat] = &[
    ("s1", "movie", "nf", "NETFLIX MOVIES", 0),
    ("s2", "movie", "nf2", "NETFLIX MOVIES", 0),
];
const ORIGIN_ROWS: &[Row] = &[
    // National versions told apart only by their tags, one without a year.
    ("s1", "movie", "nf", "qus", "Quillon Bay (US)", None),
    ("s2", "movie", "nf2", "quk", "Quillon Bay (2019) (UK)", None),
    ("s1", "movie", "nf", "mus", "Marlow House (US)", None),
    ("s1", "movie", "nf", "muk", "Marlow House (UK)", None),
    // An untagged copy of the US version's year joins that version.
    ("s2", "movie", "nf2", "mus2", "Marlow House (2008)", None),
    (
        "s1",
        "movie",
        "nf",
        "mus3",
        "Marlow House (2008) (US)",
        None,
    ),
    // One tag among the copies: tagged and plain copies are one title.
    (
        "s1",
        "movie",
        "nf",
        "pus",
        "NF - Pine Hollow (2020) (US)",
        None,
    ),
    ("s2", "movie", "nf2", "p2", "Pine Hollow", None),
    // Tags that are not countries are part of the title.
    ("s1", "movie", "nf", "r1", "Rocky Shore (1976)", None),
    ("s2", "movie", "nf2", "r2", "Rocky Shore (II)", None),
    ("s1", "movie", "nf", "h1", "Harbor Lights (2010)", None),
    ("s2", "movie", "nf2", "h2", "Harbor Lights (TV)", None),
];

#[tokio::test]
async fn different_origin_tags_keep_national_versions_apart() {
    let a = catalog_app(ORIGIN_CATS, ORIGIN_ROWS).await;
    assert_eq!(
        by_name(&a, "netflix").await,
        [
            s("s1/h1", "Harbor Lights", Some(2010), 1),
            s("s2/h2", "Harbor Lights (TV)", None, 1),
            // Each version shows its tag. The yearless US copy takes the
            // one year its own version's copies carry, never the UK one's.
            s("s1/muk", "Marlow House (UK)", None, 1),
            s("s1/mus", "Marlow House (US)", Some(2008), 3),
            s("s1/pus", "Pine Hollow", Some(2020), 2),
            s("s2/quk", "Quillon Bay (UK)", Some(2019), 1),
            s("s1/qus", "Quillon Bay (US)", None, 1),
            s("s1/r1", "Rocky Shore", Some(1976), 1),
            s("s2/r2", "Rocky Shore (II)", None, 1),
        ]
    );
    // My List names a kept-apart version with its tag, as the tab does.
    a.call(
        "watchlist.toggle",
        json!({"ref": rf("s1", "movie", "qus"), "snapshot": {"title": "Quillon Bay (US)", "contentType": "movie"}}),
    )
    .await;
    let list = a
        .call("services.myList", json!({"service": "netflix"}))
        .await;
    assert_eq!(list[0]["snapshot"]["title"], "Quillon Bay (US)");
}

const YEAR_CATS: &[Cat] = &[
    ("s1", "movie", "nf", "NETFLIX MOVIES", 0),
    ("s2", "movie", "nf2", "NETFLIX MOVIES", 0),
];
const YEAR_ROWS: &[Row] = &[
    // The title's year keys the copy; the provider's differs.
    ("s1", "movie", "nf", "q1", "Quillon Bay (2019)", Some(2020)),
    ("s2", "movie", "nf2", "q2", "Quillon Bay", Some(2020)),
    // No title year: provider years a year apart are one title...
    ("s1", "movie", "nf", "m1", "Marlow House", Some(2018)),
    ("s2", "movie", "nf2", "m2", "Marlow House", Some(2019)),
    // ...decades apart, a remake.
    ("s1", "movie", "nf", "g1", "Glass Orchard", Some(1990)),
    ("s2", "movie", "nf2", "g2", "Glass Orchard", Some(2017)),
    // Two title years: the provider year picks the one it is near.
    ("s1", "movie", "nf", "t1", "Tide Ledger (2005)", None),
    ("s1", "movie", "nf", "t2", "Tide Ledger (2019)", None),
    ("s2", "movie", "nf2", "t3", "Tide Ledger", Some(2018)),
];

#[tokio::test]
async fn the_title_year_keys_a_copy_and_provider_years_break_ties() {
    let a = catalog_app(YEAR_CATS, YEAR_ROWS).await;
    assert_eq!(
        by_name(&a, "netflix").await,
        [
            s("s1/g1", "Glass Orchard", Some(1990), 1),
            s("s2/g2", "Glass Orchard", Some(2017), 1),
            s("s1/m1", "Marlow House", Some(2018), 2),
            s("s1/q1", "Quillon Bay", Some(2019), 2),
            s("s1/t1", "Tide Ledger", Some(2005), 1),
            s("s1/t2", "Tide Ledger", Some(2019), 2),
        ]
    );
}

const LOOK_ALIKE_CATS: &[Cat] = &[
    ("s1", "live", "l_dc", "US| DISNEY CHANNEL ᴿᴬᵂ", 0),
    ("s1", "live", "l_dj", "UK| DISNEY JUNIOR ᴴᴰ", 1),
    ("s1", "live", "l_dp", "DE| 24/7 DISNEY+ ᴿᴬᵂ", 2),
    ("s1", "live", "l_pt", "US| PRIME TIME", 3),
    ("s1", "live", "l_pc", "PARAMOUNT COMEDY", 4),
    ("s1", "live", "l_ba", "US| BIG APPLE NEWS", 5),
    ("s1", "movie", "m_pt", "PRIME TIME CINEMA", 0),
    ("s1", "movie", "m_dis", "DISNEY+ MOVIES", 1),
    ("s1", "series", "s_dj", "DISNEY JUNIOR SERIES", 0),
];
const LOOK_ALIKE_ROWS: &[Row] = &[
    ("s1", "live", "l_dc", "c1", "Channel One", None),
    ("s1", "live", "l_dj", "c2", "Channel Two", None),
    ("s1", "live", "l_dp", "c3", "Channel Three", None),
    ("s1", "live", "l_pt", "c4", "Channel Four", None),
    ("s1", "live", "l_pc", "c5", "Channel Five", None),
    ("s1", "live", "l_ba", "c6", "Channel Six", None),
    ("s1", "movie", "m_pt", "p1", "Night Reel", Some(2020)),
    ("s1", "movie", "m_dis", "d1", "Mouse Garden", Some(2021)),
    ("s1", "series", "s_dj", "j1", "Little Lantern", Some(2022)),
];

#[tokio::test]
async fn linear_channels_and_time_slots_feed_no_tab() {
    let a = catalog_app(LOOK_ALIKE_CATS, LOOK_ALIKE_ROWS).await;
    let ids = |v: Value| -> Vec<String> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|g| g["categoryId"].as_str().unwrap().to_string())
            .collect()
    };
    // Disney's linear channels are not Disney+ live groups; a series group
    // named after one still holds shows the service carries.
    assert_eq!(
        ids(a
            .call("services.groups", json!({"service": "disney-plus"}))
            .await),
        ["s_dj", "m_dis", "l_dp"]
    );
    let list = a.list().await;
    let tabs: Vec<&str> = list.iter().map(|s| s["id"].as_str().unwrap()).collect();
    assert_eq!(
        tabs,
        ["disney-plus"],
        "no Prime Video, Paramount+ or Apple TV+ tab"
    );
    assert_eq!(list[0]["liveChannels"], 1);
}

#[tokio::test]
async fn left_out_groups_follow_their_source_and_go_with_it() {
    let a = app().await;
    a.settings(json!({"streaming": {"excludedGroups": ["s1|movie|c_kids", "s2|movie|d_nf", "s2|movie|d_multi"]}}))
        .await;
    let excluded = |v: Value| v["streaming"]["excludedGroups"].clone();
    // A removed source takes its left-out groups with it.
    a.call("sources.remove", json!({"id": "s2"})).await;
    assert_eq!(
        excluded(a.call("settings.get", Value::Null).await),
        json!(["s1|movie|c_kids"])
    );
    // A restore rewrites the backup's keys for the ids its sources got:
    // here the backup's "old" source was matched to s1; a key of a source
    // the restore did not carry keeps its id. Merge keeps this machine's
    // choices beside them.
    let backup = json!({"excludedGroups": [
        "old|movie|c_anime", "gone|movie|g1", "s1|series|c_nfs", "old|movie|c_kids"
    ]});
    let map: std::collections::HashMap<String, String> =
        [("old".to_string(), "s1".to_string())].into();
    let mut warnings = Vec::new();
    iptv_core::services::restore_excluded_groups(
        &a.state,
        Some(&backup),
        &map,
        false,
        &mut warnings,
    )
    .await
    .unwrap();
    assert!(warnings.is_empty(), "{warnings:?}");
    assert_eq!(
        excluded(a.call("settings.get", Value::Null).await),
        json!([
            "s1|movie|c_kids",
            "s1|movie|c_anime",
            "gone|movie|g1",
            "s1|series|c_nfs"
        ])
    );
    // Replace takes the backup's list alone.
    iptv_core::services::restore_excluded_groups(
        &a.state,
        Some(&json!({"excludedGroups": ["old|movie|c_xxx"]})),
        &map,
        true,
        &mut warnings,
    )
    .await
    .unwrap();
    assert_eq!(
        excluded(a.call("settings.get", Value::Null).await),
        json!(["s1|movie|c_xxx"])
    );
    // The left-out group's titles leave the tab.
    let all = a.all(netflix_movies()).await;
    assert!(!all.contains(&"s1/ad1".to_string()), "{all:?}");
}

#[tokio::test]
async fn an_item_lock_set_or_lifted_after_indexing_moves_the_shown_copy() {
    let a = app().await;
    let a01 = || {
        with(
            netflix_movies(),
            json!({"lang": "all", "search": "title a01"}),
        )
    };
    let shown_a01 = |page: Value| shown(&page)[0].clone();
    assert_eq!(
        shown_a01(a.call("services.titles", a01()).await),
        s("s1/a01", "Title A01", Some(2020), 3)
    );
    a.call("parental.setPin", json!({"newPin": "2468"})).await;
    let lock = |locked: bool| json!({"target": {"sourceId": "s1", "contentType": "movie", "kind": "item", "targetId": "a01", "name": "Lock"}, "locked": locked, "pin": "2468"});
    a.call("parental.setLocked", lock(true)).await;
    // The preferred copy is locked: the next one in preference shows, in
    // the titles, a sorted walk, the count and the rows.
    assert_eq!(
        shown_a01(a.call("services.titles", a01()).await),
        s("s1/k1", "Title A01", Some(2020), 2)
    );
    let all = a.all(with(netflix_movies(), json!({"sort": "name"}))).await;
    assert!(all.contains(&"s1/k1".to_string()), "{all:?}");
    assert!(!all.contains(&"s1/a01".to_string()), "{all:?}");
    a.call("parental.setLocked", lock(false)).await;
    assert_eq!(
        shown_a01(a.call("services.titles", a01()).await),
        s("s1/a01", "Title A01", Some(2020), 3)
    );
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn every_answer_reads_one_snapshot_while_imports_commit() {
    let a = Arc::new(app().await);
    a.list().await;
    let writer = {
        let a = a.clone();
        tokio::spawn(async move {
            for round in 0..20 {
                // An import commits more titles, and its background refresh
                // rebuilds pairs one by one, as after a real import.
                a.state
                    .db_call(move |c| {
                        for n in 0..5 {
                            c.execute(
                                "INSERT INTO items(source_id, content_type, item_id, category_id, title, year, position)
                                 VALUES ('s1', 'movie', ?1, 'c_nf', ?2, 2024, 1000)",
                                params![format!("w{round}_{n}"), format!("Wave {round} {n}")],
                            )?;
                        }
                        Ok(())
                    })
                    .await
                    .unwrap();
                iptv_core::services::spawn_reindex(&a.state);
                tokio::task::yield_now().await;
            }
        })
    };
    let mut pages = 0;
    while !writer.is_finished() || pages < 20 {
        for offset in [0, 5, 10] {
            let page = a
                .call(
                    "services.titles",
                    with(
                        netflix_movies(),
                        json!({"lang": "all", "offset": offset, "limit": 5}),
                    ),
                )
                .await;
            let total = page["total"].as_i64().unwrap();
            let items = page["items"].as_array().unwrap().len() as i64;
            // No hole: a page holds every title its total says it should.
            assert_eq!(items, (total - offset).clamp(0, 5), "{page}");
            let ids = refs(&page);
            let unique: HashSet<&String> = ids.iter().collect();
            assert_eq!(unique.len(), ids.len(), "{ids:?}");
            pages += 1;
        }
    }
    writer.await.unwrap();
    assert_eq!(
        a.summary("netflix").await.unwrap()["movies"],
        NETFLIX_MOVIES + 100
    );
}
