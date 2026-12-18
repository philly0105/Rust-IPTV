//! The streaming-service catalogue served to `streamer` and `streamer2`,
//! checked over HTTP against a real server on a free port.

use std::collections::{HashMap, HashSet};

use iptv_mock::services::{
    self, Account, Group, GroupLang, Kind, Scope, STREAMER, STREAMER2, STREAMER2_GROUPS,
    STREAMER_GROUPS,
};
use iptv_mock::xtream;
use serde_json::Value;

struct Mock {
    base: String,
    client: reqwest::Client,
    _shutdown: tokio::sync::oneshot::Sender<()>,
}

impl Mock {
    async fn spawn() -> Self {
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let base = format!("http://127.0.0.1:{}", listener.local_addr().unwrap().port());
        let app = iptv_mock::router_with_base(base.clone());
        let (tx, rx) = tokio::sync::oneshot::channel::<()>();
        tokio::spawn(async move {
            let _ = axum::serve(listener, app)
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });
        Mock {
            base,
            client: reqwest::Client::builder().no_gzip().build().unwrap(),
            _shutdown: tx,
        }
    }

    async fn get(&self, path: &str) -> reqwest::Response {
        self.client
            .get(format!("{}{path}", self.base))
            .send()
            .await
            .unwrap()
    }

    async fn api(&self, user: &str, query: &str) -> Value {
        let r = self
            .get(&format!(
                "/xtream/player_api.php?username={user}&password={}&{query}",
                xtream::PASSWORD
            ))
            .await;
        assert!(r.status().is_success(), "{user} {query}: {}", r.status());
        r.json().await.unwrap()
    }

    async fn list(&self, user: &str, query: &str) -> Vec<Value> {
        self.api(user, query)
            .await
            .as_array()
            .unwrap_or_else(|| panic!("{user} {query}: not a list"))
            .clone()
    }
}

fn groups(account: Account, kind: Kind) -> Vec<&'static Group> {
    account.groups().iter().filter(|g| g.kind == kind).collect()
}

fn category_action(kind: Kind) -> &'static str {
    match kind {
        Kind::Movie => "get_vod_categories",
        Kind::Series => "get_series_categories",
        Kind::Live => "get_live_categories",
    }
}

fn list_action(kind: Kind) -> &'static str {
    match kind {
        Kind::Movie => "get_vod_streams",
        Kind::Series => "get_series",
        Kind::Live => "get_live_streams",
    }
}

fn id_field(kind: Kind) -> &'static str {
    match kind {
        Kind::Series => "series_id",
        _ => "stream_id",
    }
}

#[tokio::test]
async fn both_accounts_sign_in_like_demo() {
    let m = Mock::spawn().await;
    for user in [STREAMER, STREAMER2] {
        let info = &m.api(user, "action=get_account_info").await["user_info"];
        assert_eq!(info["auth"], 1, "{user}");
        assert_eq!(info["username"], user);
        assert_eq!(info["status"], "Active");
        assert_eq!(info["is_trial"], "0");
        assert_eq!(info["active_cons"], "0");
        assert_eq!(info["max_connections"], "2");
        assert_eq!(info["exp_date"], iptv_mock::catalog::EXPIRY.to_string());
        let bare = m.api(user, "").await;
        assert_eq!(bare["user_info"]["auth"], 1);
        let wrong = m
            .get(&format!(
                "/xtream/player_api.php?username={user}&password=nope&action=get_vod_streams"
            ))
            .await
            .json::<Value>()
            .await
            .unwrap();
        assert_eq!(wrong["user_info"]["auth"], 0, "{user}");
    }
}

#[tokio::test]
async fn categories_and_rows_match_the_constants() {
    let m = Mock::spawn().await;
    for account in Account::ALL {
        let user = account.username();
        for kind in [Kind::Movie, Kind::Series, Kind::Live] {
            let expected = groups(account, kind);
            let cats = m
                .list(user, &format!("action={}", category_action(kind)))
                .await;
            let got: Vec<(String, String)> = cats
                .iter()
                .map(|c| {
                    (
                        c["category_id"].as_str().unwrap().to_string(),
                        c["category_name"].as_str().unwrap().to_string(),
                    )
                })
                .collect();
            let want: Vec<(String, String)> = expected
                .iter()
                .map(|g| (g.id.to_string(), g.name.to_string()))
                .collect();
            assert_eq!(got, want, "{user} {kind:?}");

            let rows = m.list(user, &format!("action={}", list_action(kind))).await;
            let total: usize = expected.iter().map(|g| g.count).sum();
            assert_eq!(rows.len(), total, "{user} {kind:?}");
            let known: HashSet<&str> = expected.iter().map(|g| g.id).collect();
            for row in &rows {
                let cat = row["category_id"].as_str().unwrap();
                assert!(known.contains(cat), "{user}: row in unknown category {cat}");
            }
            for g in &expected {
                let one = m
                    .list(
                        user,
                        &format!("action={}&category_id={}", list_action(kind), g.id),
                    )
                    .await;
                assert_eq!(one.len(), g.count, "{user} {}", g.name);
                assert!(one.iter().all(|r| r["category_id"] == g.id));
            }
        }
    }
    assert_eq!(
        m.list(STREAMER, "action=get_vod_streams").await.len(),
        services::STREAMER_MOVIE_ROWS
    );
    assert_eq!(
        m.list(STREAMER, "action=get_series").await.len(),
        services::STREAMER_SERIES_ROWS
    );
    assert_eq!(
        m.list(STREAMER, "action=get_live_streams").await.len(),
        services::STREAMER_LIVE_CHANNELS
    );
    assert_eq!(
        m.list(STREAMER2, "action=get_vod_streams").await.len(),
        services::STREAMER2_MOVIE_ROWS
    );
    assert_eq!(
        m.list(STREAMER2, "action=get_series").await.len(),
        services::STREAMER2_SERIES_ROWS
    );
    assert!(m
        .list(STREAMER2, "action=get_live_streams")
        .await
        .is_empty());
}

#[tokio::test]
async fn ids_never_repeat_across_accounts() {
    let m = Mock::spawn().await;
    let mut seen = HashSet::new();
    for account in Account::ALL {
        for kind in [Kind::Movie, Kind::Series, Kind::Live] {
            for row in m
                .list(account.username(), &format!("action={}", list_action(kind)))
                .await
            {
                let id = row[id_field(kind)].as_u64().unwrap();
                assert!(seen.insert(id), "id {id} repeats");
            }
        }
    }
    let cats: Vec<&str> = STREAMER_GROUPS
        .iter()
        .chain(&STREAMER2_GROUPS)
        .map(|g| g.id)
        .collect();
    assert_eq!(cats.iter().collect::<HashSet<_>>().len(), cats.len());
}

fn pick_three(rows: &[Value]) -> [&Value; 3] {
    [&rows[0], &rows[rows.len() / 2], &rows[rows.len() - 1]]
}

#[tokio::test]
async fn details_answer_for_first_middle_and_last() {
    let m = Mock::spawn().await;
    for account in Account::ALL {
        let user = account.username();
        let movies = m.list(user, "action=get_vod_streams").await;
        for row in pick_three(&movies) {
            let id = row["stream_id"].as_u64().unwrap();
            let v = m
                .api(user, &format!("action=get_vod_info&vod_id={id}"))
                .await;
            assert_eq!(v["movie_data"]["stream_id"], id, "{user} {id}");
            assert_eq!(v["movie_data"]["name"], row["name"]);
            assert_eq!(v["movie_data"]["category_id"], row["category_id"]);
            for key in ["plot", "genre", "director", "cast", "cover_big"] {
                assert!(
                    !v["info"][key].as_str().unwrap().is_empty(),
                    "{user} {id} {key}"
                );
            }
            assert_eq!(v["info"]["backdrop_path"].as_array().unwrap().len(), 1);
            let file = m
                .get(&format!("/xtream/movie/{user}/secret/{id}.mp4"))
                .await;
            assert!(file.status().is_success(), "{user} movie {id}");
            assert_eq!(file.headers()["content-type"], "video/mp4");
            assert_eq!(
                file.bytes().await.unwrap().as_ref(),
                iptv_mock::media::SAMPLE_MP4
            );
        }
        let series = m.list(user, "action=get_series").await;
        for row in pick_three(&series) {
            let id = row["series_id"].as_u64().unwrap();
            let v = m
                .api(user, &format!("action=get_series_info&series_id={id}"))
                .await;
            assert_eq!(v["seasons"].as_array().unwrap().len(), 2, "{user} {id}");
            assert_eq!(v["info"]["name"], row["name"]);
            for season in ["1", "2"] {
                let eps = v["episodes"][season].as_array().unwrap();
                assert_eq!(eps.len(), 3, "{user} {id} season {season}");
                for ep in eps {
                    let eid: u32 = ep["id"].as_str().unwrap().parse().unwrap();
                    let s: u32 = season.parse().unwrap();
                    let n = ep["episode_num"].as_u64().unwrap() as u32;
                    assert_eq!(eid, services::episode_id(id as u32, s, n));
                    assert!(ep["title"]
                        .as_str()
                        .unwrap()
                        .starts_with(row["name"].as_str().unwrap()));
                }
            }
            let first = v["episodes"]["1"][0]["id"].as_str().unwrap();
            let file = m
                .get(&format!("/xtream/series/{user}/secret/{first}.mp4"))
                .await;
            assert!(file.status().is_success(), "{user} episode {first}");
            assert_eq!(
                file.bytes().await.unwrap().as_ref(),
                iptv_mock::media::SAMPLE_MP4
            );
        }
        // Another account's ids, movie ids as series and unknown ids answer empty.
        let other = match account {
            Account::Streamer => 45_001,
            Account::Streamer2 => 40_001,
        };
        let v = m
            .api(user, &format!("action=get_vod_info&vod_id={other}"))
            .await;
        assert_eq!(v["movie_data"], serde_json::json!([]));
        let movie = movies[0]["stream_id"].as_u64().unwrap();
        let v = m
            .api(user, &format!("action=get_series_info&series_id={movie}"))
            .await;
        assert_eq!(v["episodes"], serde_json::json!([]));
        let v = m.api(user, "action=get_vod_info&vod_id=201").await;
        assert_eq!(v["info"], serde_json::json!([]));
    }
}

#[tokio::test]
async fn live_channels_play_and_have_a_guide() {
    let m = Mock::spawn().await;
    let live = m.list(STREAMER, "action=get_live_streams").await;
    for ch in pick_three(&live) {
        let id = ch["stream_id"].as_u64().unwrap();
        let epg = m
            .api(
                STREAMER,
                &format!("action=get_short_epg&stream_id={id}&limit=3"),
            )
            .await;
        assert_eq!(epg["epg_listings"].as_array().unwrap().len(), 3, "{id}");
        let table = m
            .api(
                STREAMER,
                &format!("action=get_simple_data_table&stream_id={id}"),
            )
            .await;
        let now_playing = table["epg_listings"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| p["now_playing"] == 1)
            .count();
        assert_eq!(now_playing, 1, "{id}");
        let hls = m
            .get(&format!("/xtream/live/{STREAMER}/secret/{id}.m3u8"))
            .await;
        assert!(hls.status().is_success());
        assert!(hls.text().await.unwrap().starts_with("#EXTM3U"));
        let logo = m
            .get(&format!(
                "/img/logo/{}.svg",
                ch["epg_channel_id"].as_str().unwrap()
            ))
            .await;
        assert!(logo.status().is_success());
    }
    let xml = m
        .get(&format!(
            "/xtream/xmltv.php?username={STREAMER}&password=secret"
        ))
        .await
        .text()
        .await
        .unwrap();
    for ch in &live {
        let epg_id = ch["epg_channel_id"].as_str().unwrap();
        assert!(
            xml.contains(&format!("<channel id=\"{epg_id}\">")),
            "{epg_id}"
        );
    }
    assert!(!xml.contains("bbc1.uk"));
    let m3u = m
        .get(&format!(
            "/xtream/get.php?username={STREAMER}&password=secret&type=m3u_plus"
        ))
        .await
        .text()
        .await
        .unwrap();
    assert_eq!(
        m3u.matches("#EXTINF").count(),
        services::STREAMER_LIVE_CHANNELS
    );
    assert!(m3u.contains("group-title=\"US| NETFLIX ON AIR ᴿᴬᵂ ⁶⁰ᶠᵖˢ\""));
}

/// Name and year of a row as the app keys duplicates: the `FR - ` prefix
/// and the `(yyyy)` suffix removed.
fn key(row: &Value) -> (String, String) {
    let title = row["title"]
        .as_str()
        .or(row["name"].as_str())
        .unwrap()
        .trim_start_matches("FR - ")
        .to_string();
    (title, row["year"].as_str().unwrap().to_string())
}

#[tokio::test]
async fn duplicates_are_real_and_the_rest_unique() {
    let m = Mock::spawn().await;
    for (kind, action) in [
        (Kind::Movie, "get_vod_streams"),
        (Kind::Series, "get_series"),
    ] {
        let mut by_group: HashMap<String, Vec<Value>> = HashMap::new();
        let mut copies: HashMap<(String, String), usize> = HashMap::new();
        for account in Account::ALL {
            for row in m
                .list(account.username(), &format!("action={action}"))
                .await
            {
                *copies.entry(key(&row)).or_default() += 1;
                by_group
                    .entry(row["category_id"].as_str().unwrap().to_string())
                    .or_default()
                    .push(row);
            }
        }
        let mut borrowed: HashSet<(String, String)> = HashSet::new();
        for g in STREAMER_GROUPS
            .iter()
            .chain(&STREAMER2_GROUPS)
            .filter(|g| g.kind == kind)
        {
            let rows = &by_group[g.id];
            let Some(b) = g.borrow else { continue };
            let from = &by_group[b.from];
            for i in 0..b.count {
                let copy = &rows[i];
                let original = &from[b.offset + i * b.stride];
                assert_eq!(key(copy), key(original), "{} row {i}", g.name);
                assert_eq!(copy["rating"], original["rating"], "{} row {i}", g.name);
                if g.prefix.is_empty() {
                    assert_eq!(copy["name"], original["name"], "{} row {i}", g.name);
                } else {
                    let name = copy["name"].as_str().unwrap();
                    assert_eq!(
                        name.strip_prefix(g.prefix).unwrap(),
                        original["name"].as_str().unwrap()
                    );
                }
                borrowed.insert(key(original));
            }
            for row in &rows[b.count..] {
                assert!(
                    !borrowed.contains(&key(row)),
                    "{}: fresh row repeats",
                    g.name
                );
            }
        }
        for (k, n) in &copies {
            if !borrowed.contains(k) {
                assert_eq!(*n, 1, "{k:?} appears {n} times without being borrowed");
            } else {
                assert!(*n >= 2, "{k:?}");
            }
        }
        // French rows carry the prefix, others never do.
        for g in STREAMER_GROUPS.iter().filter(|g| g.kind == kind) {
            for row in &by_group[g.id] {
                let name = row["name"].as_str().unwrap();
                assert_eq!(name.starts_with("FR - "), g.prefix == "FR - ", "{name}");
            }
        }
    }
}

#[tokio::test]
async fn the_4k_twins_repeat_their_plain_group() {
    let m = Mock::spawn().await;
    for (plain, twin, action) in [
        (
            services::NETFLIX_MOVIES,
            services::NETFLIX_MOVIES_4K,
            "get_vod_streams",
        ),
        (
            services::NETFLIX_SERIES,
            services::NETFLIX_SERIES_4K,
            "get_series",
        ),
    ] {
        let plain = m
            .list(STREAMER, &format!("action={action}&category_id={plain}"))
            .await;
        let twin = m
            .list(STREAMER, &format!("action={action}&category_id={twin}"))
            .await;
        let plain_keys: HashSet<_> = plain.iter().map(key).collect();
        assert!(!twin.is_empty());
        assert!(twin.iter().all(|r| plain_keys.contains(&key(r))));
    }
}

#[tokio::test]
async fn years_ratings_and_added_times_vary() {
    let m = Mock::spawn().await;
    let mut rows = m.list(STREAMER, "action=get_vod_streams").await;
    rows.extend(m.list(STREAMER, "action=get_series").await);
    let n = rows.len();
    let no_year: Vec<&Value> = rows.iter().filter(|r| r["year"] == "").collect();
    let unrated = rows.iter().filter(|r| r["rating"] == "").count();
    assert!(
        (n / 7..=n / 4).contains(&no_year.len()),
        "{} of {n} without a year",
        no_year.len()
    );
    assert!(
        (n / 9..=n / 4).contains(&unrated),
        "{unrated} of {n} unrated"
    );
    for r in &no_year {
        let name = r["name"].as_str().unwrap();
        assert!(!name.ends_with(')'), "{name}");
        if r["stream_type"] == "series" {
            assert_eq!(r["releaseDate"], "");
        }
    }
    for r in rows
        .iter()
        .filter(|r| r["stream_type"] == "movie" && r["year"] != "")
    {
        let year = r["year"].as_str().unwrap();
        assert!(r["name"].as_str().unwrap().ends_with(&format!("({year})")));
    }
    let years: HashSet<&str> = rows
        .iter()
        .filter_map(|r| r["year"].as_str())
        .filter(|y| !y.is_empty())
        .collect();
    assert_eq!(years.len(), 8, "{years:?}");
    let epoch = iptv_mock::catalog::EPOCH;
    let added: Vec<i64> = rows
        .iter()
        .map(|r| {
            r["added"]
                .as_str()
                .or(r["last_modified"].as_str())
                .unwrap()
                .parse()
                .unwrap()
        })
        .collect();
    assert!(added
        .iter()
        .all(|a| *a <= epoch && *a > epoch - 730 * 86_400));
    assert!(added.iter().max().unwrap() - added.iter().min().unwrap() > 400 * 86_400);
    // The newest titles are not the best rated ones.
    let mut by_added: Vec<&Value> = rows.iter().collect();
    by_added.sort_by_key(|r| {
        std::cmp::Reverse(
            r["added"]
                .as_str()
                .or(r["last_modified"].as_str())
                .unwrap()
                .parse::<i64>()
                .unwrap(),
        )
    });
    let mut by_rating: Vec<&Value> = rows.iter().filter(|r| r["rating"] != "").collect();
    by_rating.sort_by(|a, b| {
        let f = |r: &Value| r["rating"].as_str().unwrap().parse::<f64>().unwrap();
        f(b).total_cmp(&f(a))
    });
    let newest: HashSet<String> = by_added
        .iter()
        .take(10)
        .map(|r| r["name"].to_string())
        .collect();
    let best: HashSet<String> = by_rating
        .iter()
        .take(10)
        .map(|r| r["name"].to_string())
        .collect();
    assert!(newest.intersection(&best).count() < 5);
}

#[tokio::test]
async fn posters_show_the_title() {
    let m = Mock::spawn().await;
    let movies = m.list(STREAMER, "action=get_vod_streams").await;
    let row = &movies[0];
    let url = row["stream_icon"].as_str().unwrap();
    let svg = m
        .client
        .get(url)
        .send()
        .await
        .unwrap()
        .text()
        .await
        .unwrap();
    let title = row["title"].as_str().unwrap();
    let first_word = title.split_whitespace().next().unwrap();
    assert!(svg.contains(first_word), "{title} not on its poster");
    let series = m.list(STREAMER, "action=get_series").await;
    let backdrop = series[0]["backdrop_path"][0].as_str().unwrap();
    assert!(m
        .client
        .get(backdrop)
        .send()
        .await
        .unwrap()
        .status()
        .is_success());
}

#[tokio::test]
async fn totals_follow_the_language_scopes() {
    for t in &services::SERVICE_TOTALS {
        for scope in [Scope::En, Scope::EnglishOnly, Scope::All] {
            assert_eq!(
                services::distinct_titles(t.service, Kind::Movie, &[Account::Streamer], scope),
                t.movies.streamer.get(scope),
                "{}",
                t.service
            );
            assert_eq!(
                services::distinct_titles(t.service, Kind::Series, &Account::ALL, scope),
                t.series.both.get(scope),
                "{}",
                t.service
            );
        }
    }
    let netflix = services::totals("netflix").unwrap();
    assert_eq!(netflix.movies.streamer.en, 80);
    assert_eq!(netflix.movies.both.all, 88);
    assert!(services::totals("tubi").is_none());
    // The look-alikes belong to no service and every group's language is set.
    for g in STREAMER_GROUPS.iter() {
        if [
            "PARAMOUNT PICTURES",
            "UNIVERSAL",
            "TURKISH ATV SERIES",
            "PAKISTAN DRAMA",
        ]
        .contains(&g.name)
            || g.name.contains("ROKU")
        {
            assert!(g.service.is_none(), "{}", g.name);
        } else {
            assert!(g.service.is_some(), "{}", g.name);
        }
        if g.name.contains("[FR]") {
            assert_eq!(g.lang, GroupLang::Other("fr"));
        }
    }
}

#[tokio::test]
async fn the_base_catalogue_is_unchanged_for_demo() {
    let m = Mock::spawn().await;
    let cats = m.list(xtream::USERNAME, "action=get_vod_categories").await;
    let names: Vec<&str> = cats
        .iter()
        .map(|c| c["category_name"].as_str().unwrap())
        .collect();
    assert_eq!(names, ["Action & Mystery", "Drama & Family"]);
    assert_eq!(
        m.list(xtream::USERNAME, "action=get_vod_streams")
            .await
            .len(),
        30
    );
    assert_eq!(
        m.list(xtream::USERNAME, "action=get_series").await.len(),
        10
    );
    assert_eq!(
        m.list(xtream::USERNAME, "action=get_live_streams")
            .await
            .len(),
        40
    );
    assert_eq!(m.list("limit2", "action=get_vod_streams").await.len(), 30);
    let info = &m.api(xtream::USERNAME, "").await["user_info"];
    assert_eq!(info["username"], xtream::USERNAME);
}
