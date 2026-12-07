//! Property tests for M3U import bugs (hardening run, bugs-rust-1):
//!
//! - 5b065ff6: state saved on episodes stored as movies lost track of them
//!   when the provider rotated the token in every URL; migrated history
//!   kept whichever episode came first, not the newest view; a series whose
//!   episodes all came in watched did not get the series mark.
//! - 936d1e89: the start-up sweep deleted staged playlist text whose move
//!   failed, and only a pasted-text import finished a pending move.
//! - 5134db29: a refused `sources.update` of a large text could leave the
//!   new text in place of the stored playlist.
//! - 2a309d8a: catalogs an older import version wrote were not re-imported
//!   at start-up; a movie group's hidden flag and parental lock did not
//!   follow its episodes into the series category; `catalog.item` gave an
//!   M3U movie no link to play or download.

#[path = "m3u_support.rs"]
mod support;

use iptv_core::m3u::importer::{playlist_sha, IMPORT_VERSION, RAW_INLINE_MAX};
use iptv_core::rpc::build_router;
use iptv_core::sources::{self, schedule};
use proptest::prelude::*;
use proptest::sample::select;
use proptest::test_runner::Config;
use rusqlite::params;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;
use std::time::Duration;
use support::*;

/// A few cases (each builds a store and imports), no regression files.
fn cases(n: u32) -> Config {
    Config {
        cases: n,
        max_shrink_iters: 32,
        failure_persistence: None,
        ..Config::default()
    }
}

fn rt() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

async fn call(env: &Env, cmd: &str, args: Value) -> Value {
    build_router()
        .dispatch(env.state.clone(), cmd, args)
        .await
        .unwrap_or_else(|e| panic!("{cmd} failed: {} {:?}", e.message, e.code))
}

async fn exec(env: &Env, sql: &'static str, source_id: &str) {
    let sid = source_id.to_string();
    env.state
        .db_call(move |c| {
            c.execute(sql, params![sid])?;
            Ok(())
        })
        .await
        .unwrap();
}

/// Rows of `sql` (the source id as `?1`), three text columns each.
async fn rows3(env: &Env, sql: &'static str, source_id: &str) -> Vec<[String; 3]> {
    let sid = source_id.to_string();
    env.state
        .db_call(move |c| {
            let mut st = c.prepare(sql)?;
            let rows = st
                .query_map(params![sid], |r| Ok([r.get(0)?, r.get(1)?, r.get(2)?]))?
                .collect::<Result<Vec<_>, _>>()?;
            Ok(rows)
        })
        .await
        .unwrap()
}

/// Stores a sha no import of this version writes: the next import rewrites
/// the catalog.
const STALE_SHA: &str = "UPDATE m3u_raw SET sha256 = 'v2' WHERE source_id = ?1";

/// (favorite, saved position with its watched flag, locked) for one episode.
type Marks = (bool, Option<bool>, bool);

/// Episode `e` of season 1 of `show` in group `group`, with its URL.
fn episode(show: &str, group: &str, token: &str, id: u32, e: usize) -> (String, String, String) {
    let name = format!("{show} S01E{e:02}");
    let url = format!("http://h:8080/series/u/{token}/{id}.mkv");
    let line = format!("#EXTINF:-1 group-title=\"{group}\",{name}\n{url}\n");
    (name, url, line)
}

/// The one series of `source_id`: its ref and its episode ids by number.
async fn only_series(env: &Env, source_id: &str) -> (Value, BTreeMap<i64, String>) {
    let page = call(env, "catalog.series", json!({ "sourceId": source_id })).await;
    assert_eq!(page["total"], 1, "{page}");
    let series_ref = page["items"][0]["ref"].clone();
    let detail = call(env, "m3u.seriesDetail", json!({ "ref": series_ref })).await;
    let mut ids = BTreeMap::new();
    for season in detail["seasons"].as_array().unwrap() {
        for e in season["episodes"].as_array().unwrap() {
            ids.insert(
                e["episode"].as_i64().unwrap(),
                e["id"].as_str().unwrap().to_string(),
            );
        }
    }
    (series_ref, ids)
}

/// `n` episode numbers in a random order.
fn order(n: std::ops::Range<usize>) -> impl Strategy<Value = Vec<usize>> {
    n.prop_flat_map(|n| Just((1..=n).collect::<Vec<_>>()).prop_shuffle())
}

proptest! {
    #![proptest_config(cases(10))]

    /// 5b065ff6: history on any number of episodes stored as movies leaves
    /// one series entry with the newest view and its snapshot, whatever
    /// order the playlist lists them in.
    #[test]
    fn migrated_history_keeps_the_newest_episode_view(
        (listed, minutes) in order(2..6).prop_flat_map(|o| {
            let n = o.len();
            (Just(o), prop::collection::vec(0i64..5_000, n))
        }),
    ) {
        rt().block_on(async {
            let eps: Vec<_> = listed
                .iter()
                .map(|&e| episode("Dark", "Drama", "p", 5000 + e as u32, e))
                .collect();
            let text = format!("#EXTM3U\n{}", eps.iter().map(|e| e.2.as_str()).collect::<String>());
            let env = env().await;
            let src = add_text(&env.state, "Plus", &text).await;
            let base = chrono::DateTime::parse_from_rfc3339("2026-01-01T00:00:00Z").unwrap();
            // Distinct times: the index breaks ties.
            let views: Vec<(String, String)> = eps
                .iter()
                .zip(&minutes)
                .enumerate()
                .map(|(i, ((name, url, _), m))| {
                    let at = base + chrono::Duration::seconds(m * 60 + i as i64);
                    (
                        iptv_core::m3u::item_id(url, name),
                        at.format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string(),
                    )
                })
                .collect();
            let newest = views.iter().map(|v| v.1.clone()).max().unwrap();
            let sid = src.id.clone();
            env.state
                .db_call(move |c| {
                    for (id, at) in views {
                        c.execute(
                            "INSERT INTO recent (source_id, content_type, item_id, viewed_at, snapshot_json)
                             VALUES (?1, 'movie', ?2, ?3, json_object('title', 'Old', 'posterUrl', ?3))",
                            params![sid, id, at],
                        )?;
                    }
                    c.execute(STALE_SHA, params![sid])?;
                    Ok(())
                })
                .await
                .unwrap();
            sources::refresh(env.state.clone(), &src.id).await.unwrap();
            let (series_ref, _) = only_series(&env, &src.id).await;
            let series = format!("series/{}", series_ref["itemId"].as_str().unwrap());
            let recent = rows3(
                &env,
                "SELECT content_type || '/' || item_id, viewed_at,
                        json_extract(snapshot_json, '$.posterUrl') FROM recent WHERE source_id = ?1",
                &src.id,
            )
            .await;
            prop_assert_eq!(recent, vec![[series, newest.clone(), newest]], "listed {:?}", listed);
            Ok(())
        })?;
    }

    /// 5b065ff6: episodes watched while stored as movies mark their series
    /// watched exactly when every episode of it came in watched.
    #[test]
    fn migrated_watched_episodes_mark_only_complete_series(
        shows in prop::collection::vec(
            prop::collection::vec(prop::option::of(any::<bool>()), 1..4),
            1..4,
        ),
    ) {
        rt().block_on(async {
            const NAMES: [&str; 3] = ["Bluey", "Planet Earth", "Skins"];
            let mut text = String::from("#EXTM3U\n");
            let mut positions = Vec::new();
            for (s, eps) in shows.iter().enumerate() {
                for (e, watched) in eps.iter().enumerate() {
                    let (name, url, line) =
                        episode(NAMES[s], &format!("G{s}"), "p", 9000 + (s * 100 + e) as u32, e + 1);
                    text.push_str(&line);
                    if let Some(w) = watched {
                        positions.push((iptv_core::m3u::item_id(&url, &name), *w));
                    }
                }
            }
            let env = env().await;
            let src = add_text(&env.state, "Plus", &text).await;
            let sid = src.id.clone();
            env.state
                .db_call(move |c| {
                    for (id, watched) in positions {
                        c.execute(
                            "INSERT INTO playback_positions (source_id, content_type, item_id, position_seconds, watched)
                             VALUES (?1, 'movie', ?2, 300, ?3)",
                            params![sid, id, watched],
                        )?;
                    }
                    c.execute(STALE_SHA, params![sid])?;
                    Ok(())
                })
                .await
                .unwrap();
            sources::refresh(env.state.clone(), &src.id).await.unwrap();
            let page = call(&env, "catalog.series", json!({ "sourceId": src.id })).await;
            let items = page["items"].as_array().unwrap();
            prop_assert_eq!(items.len(), shows.len(), "{}", page);
            for item in items {
                let s = NAMES.iter().position(|n| item["title"] == *n).expect("a known show");
                let complete = shows[s].iter().all(|w| *w == Some(true));
                let marked = call(&env, "positions.watchedContains", json!({ "refs": [item["ref"]] })).await;
                let marked = !marked.as_array().unwrap().is_empty();
                prop_assert_eq!(marked, complete, "{} {:?}", NAMES[s], shows[s]);
            }
            Ok(())
        })?;
    }

    /// 5b065ff6: after the provider rotates the token in every URL, the
    /// favorites, positions and item locks saved on episodes stored as
    /// movies move to their series.
    #[test]
    fn episode_state_follows_a_token_rotation(
        marks in prop::collection::vec((any::<bool>(), prop::option::of(any::<bool>()), any::<bool>()), 2..5),
        token in "[a-z0-9]{4,10}",
    ) {
        rt().block_on(async {
            let eps: Vec<_> = (1..=marks.len())
                .map(|e| episode("Dark", "Drama", "p", 5000 + e as u32, e))
                .collect();
            let text = format!("#EXTM3U\n{}", eps.iter().map(|e| e.2.as_str()).collect::<String>());
            let env = env().await;
            let src = add_text(&env.state, "Plus", &text).await;
            let drama = iptv_core::m3u::group_id("Drama");
            let rows: Vec<(String, String, Marks)> = eps
                .iter()
                .zip(&marks)
                .map(|((name, url, _), m)| (iptv_core::m3u::item_id(url, name), name.clone(), *m))
                .collect();
            let rotated = text.replace("/u/p/", &format!("/u/{token}/"));
            let sid = src.id.clone();
            env.state
                .db_call(move |c| {
                    c.execute(
                        "DELETE FROM items WHERE source_id = ?1 AND content_type = 'series'",
                        params![sid],
                    )?;
                    for (id, title, (fav, pos, lock)) in rows {
                        c.execute(
                            "INSERT INTO items (source_id, content_type, item_id, category_id, title)
                             VALUES (?1, 'movie', ?2, ?3, ?4)",
                            params![sid, id, drama, title],
                        )?;
                        if fav {
                            c.execute(
                                "INSERT INTO favorites (source_id, content_type, item_id, snapshot_json)
                                 VALUES (?1, 'movie', ?2, '{\"title\":\"Old\"}')",
                                params![sid, id],
                            )?;
                        }
                        if let Some(watched) = pos {
                            c.execute(
                                "INSERT INTO playback_positions (source_id, content_type, item_id, position_seconds, duration_seconds, watched)
                                 VALUES (?1, 'movie', ?2, 2000, 2100, ?3)",
                                params![sid, id, watched],
                            )?;
                        }
                        if lock {
                            c.execute(
                                "INSERT INTO parental_locks (source_id, content_type, kind, target_id, name, created_at)
                                 VALUES (?1, 'movie', 'item', ?2, 'Old', '2026-01-01T00:00:00Z')",
                                params![sid, id],
                            )?;
                        }
                    }
                    c.execute(
                        "UPDATE m3u_raw SET raw = ?2, sha256 = 'v2' WHERE source_id = ?1",
                        params![sid, rotated],
                    )?;
                    Ok(())
                })
                .await
                .unwrap();
            sources::refresh(env.state.clone(), &src.id).await.unwrap();
            let (series_ref, ids) = only_series(&env, &src.id).await;
            let series = series_ref["itemId"].as_str().unwrap().to_string();
            let one = |any: bool, kind: &str| {
                if any { vec![["series".to_string(), series.clone(), kind.to_string()]] } else { vec![] }
            };
            let favs = rows3(&env, "SELECT content_type, item_id, 'fav' FROM favorites WHERE source_id = ?1", &src.id).await;
            prop_assert_eq!(favs, one(marks.iter().any(|m| m.0), "fav"));
            let locks = rows3(
                &env,
                "SELECT content_type, target_id, kind FROM parental_locks WHERE source_id = ?1 AND kind = 'item'",
                &src.id,
            )
            .await;
            prop_assert_eq!(locks, one(marks.iter().any(|m| m.2), "item"));
            let positions: BTreeSet<[String; 3]> = rows3(
                &env,
                "SELECT content_type || '/' || item_id, episode_id, CAST(watched AS TEXT)
                 FROM playback_positions WHERE source_id = ?1",
                &src.id,
            )
            .await
            .into_iter()
            .collect();
            let mut want: BTreeSet<[String; 3]> = marks
                .iter()
                .enumerate()
                .filter_map(|(i, m)| {
                    m.1.map(|w| [format!("series/{series}"), ids[&(i as i64 + 1)].clone(), (w as i64).to_string()])
                })
                .collect();
            // Episodes that all arrive watched complete their series, which
            // gets the series-level mark (episode id '') as well.
            if marks.iter().all(|m| m.1 == Some(true)) {
                want.insert([format!("series/{series}"), String::new(), "1".to_string()]);
            }
            prop_assert_eq!(positions, want, "token {}", token);
            Ok(())
        })?;
    }
}

/// What a source's staged text is doing when the app starts.
#[derive(Debug, Clone, Copy)]
enum Staged {
    /// A committed update whose text can be moved into place.
    Committed,
    /// A committed update whose move fails (a directory where the copy goes).
    MoveFails,
    /// An update that never committed: no mark.
    Uncommitted,
}

async fn staged_marks(env: &Env, id: &str) -> i64 {
    let key = format!("m3u_staged:{id}");
    env.state
        .db_call(move |c| {
            Ok(c.query_row(
                "SELECT count(*) FROM app_state WHERE key = ?1",
                [&key],
                |r| r.get(0),
            )?)
        })
        .await
        .unwrap()
}

async fn mark_staged(env: &Env, id: &str) {
    exec(
        env,
        "INSERT INTO app_state (key, value) VALUES ('m3u_staged:' || ?1, '1')",
        id,
    )
    .await;
}

proptest! {
    #![proptest_config(cases(12))]

    /// 936d1e89: at start-up, committed staged text goes into place, text
    /// whose move fails stays with its mark for the next import, and text
    /// that never committed is swept.
    #[test]
    fn start_up_keeps_staged_text_whose_move_fails(
        states in prop::collection::vec(
            select(&[Staged::Committed, Staged::MoveFails, Staged::Uncommitted][..]),
            1..5,
        ),
    ) {
        rt().block_on(async {
            let env = env().await;
            let mut sources = Vec::new();
            for (i, st) in states.iter().enumerate() {
                let src = add_text(&env.state, &format!("S{i}"), &gen_m3u(3 + i, 1)).await;
                let staged = iptv_core::m3u::staged_playlist_path(&env.state.data_dir, &src.id);
                let cache = iptv_core::m3u::cached_playlist_path(&env.state.data_dir, &src.id);
                let text = gen_m3u(10 + i, 2);
                std::fs::create_dir_all(staged.parent().unwrap()).unwrap();
                std::fs::write(&staged, &text).unwrap();
                match st {
                    Staged::Committed => mark_staged(&env, &src.id).await,
                    Staged::MoveFails => {
                        mark_staged(&env, &src.id).await;
                        std::fs::create_dir_all(&cache).unwrap();
                    }
                    Staged::Uncommitted => {}
                }
                sources.push((src.id, staged, cache, text, *st));
            }
            iptv_core::m3u::init(env.state.clone()).await.unwrap();
            for (id, staged, cache, text, st) in &sources {
                let marks = staged_marks(&env, id).await;
                let kept = std::fs::read_to_string(staged).ok();
                match st {
                    Staged::Committed => {
                        let placed = std::fs::read_to_string(cache).ok();
                        prop_assert_eq!(placed.as_ref(), Some(text));
                        prop_assert_eq!((kept, marks), (None, 0));
                    }
                    Staged::MoveFails => {
                        prop_assert_eq!((kept.as_ref(), marks), (Some(text), 1), "{:?}", states);
                    }
                    Staged::Uncommitted => prop_assert_eq!((kept, marks), (None, 0)),
                }
            }
            Ok(())
        })?;
    }
}

proptest! {
    #![proptest_config(cases(6))]

    /// 936d1e89: a source switched from pasted text to a URL with an update
    /// still waiting to move finishes that move at its next import, so the
    /// next start-up never moves stale text over the downloaded copy.
    #[test]
    fn a_url_import_finishes_a_pending_move(
        (stale_n, url_n) in (3usize..30, 3usize..30),
    ) {
        rt().block_on(async {
            let env = env().await;
            let body = gen_m3u(url_n, 2).replace("Channel ", "Url ");
            let stub = stub(&body).await;
            let src = iptv_core::sources::add(env.state.clone(), url_args(&stub.url(), false))
                .await
                .map_err(|e| e.error)
                .unwrap();
            let staged = iptv_core::m3u::staged_playlist_path(&env.state.data_dir, &src.id);
            std::fs::create_dir_all(staged.parent().unwrap()).unwrap();
            std::fs::write(&staged, gen_m3u(stale_n, 1)).unwrap();
            mark_staged(&env, &src.id).await;
            sources::refresh(env.state.clone(), &src.id).await.unwrap();
            prop_assert_eq!(staged_marks(&env, &src.id).await, 0, "the move was finished");
            iptv_core::m3u::init(env.state.clone()).await.unwrap();
            let refreshed = sources::refresh(env.state.clone(), &src.id).await.unwrap();
            prop_assert_eq!(refreshed.channel_count, url_n as i64);
            let names: Vec<String> = call(&env, "catalog.channels", json!({ "sourceId": src.id, "query": { "limit": 100 } }))
                .await["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["name"].as_str().unwrap_or_default().to_string())
                .collect();
            prop_assert!(names.iter().all(|n| n.starts_with("Url ")), "{:?}", names);
            Ok(())
        })?;
    }
}

/// A playlist over the inline limit: `n` channels named `{name} i`, padded
/// with comment lines.
fn large_text(n: usize, name: &str) -> String {
    let per = RAW_INLINE_MAX as usize / n + 64;
    let pad = "x".repeat(per);
    let mut s = String::from("#EXTM3U\n");
    for i in 0..n {
        s.push_str(&format!(
            "# {pad}\n#EXTINF:-1 group-title=\"G\",{name} {i}\nhttp://h.example/{i}.ts\n"
        ));
    }
    assert!(s.len() as u64 > RAW_INLINE_MAX);
    s
}

fn playlist_files(dir: &Path) -> Vec<String> {
    let mut v: Vec<String> = std::fs::read_dir(dir.join("playlists"))
        .map(|rd| {
            rd.flatten()
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default();
    v.sort();
    v
}

proptest! {
    #![proptest_config(cases(3))]

    /// 5134db29: a large new text reaches the stored copy only when the
    /// update commits; a refused update keeps the stored playlist and leaves
    /// no staged file.
    #[test]
    fn a_refused_large_update_keeps_the_stored_playlist(
        n in 200usize..800,
        renamed in "[A-Z][a-z]{2,8}",
    ) {
        rt().block_on(async {
            let env = env().await;
            let text = large_text(n, "Channel");
            let src = add_text(&env.state, "Big paste", &text).await;
            let path = iptv_core::m3u::cached_playlist_path(&env.state.data_dir, &src.id);
            let new_text = text.replace("Channel ", &format!("{renamed} "));
            let patch = || sources::SourcePatch {
                text: Some(new_text.clone()),
                ..Default::default()
            };
            env.state
                .db_call(|c| {
                    c.execute_batch(
                        "CREATE TRIGGER refuse_update BEFORE UPDATE OF updated_at ON sources
                         BEGIN SELECT RAISE(ABORT, 'refused'); END;",
                    )?;
                    Ok(())
                })
                .await
                .unwrap();
            prop_assert!(sources::update(&env.state, &src.id, patch()).await.is_err());
            prop_assert!(std::fs::read_to_string(&path).unwrap() == text, "the stored copy changed");
            prop_assert_eq!(playlist_files(&env.state.data_dir), vec![format!("{}.m3u", src.id)]);
            env.state
                .db_call(|c| {
                    c.execute_batch("DROP TRIGGER refuse_update;")?;
                    Ok(())
                })
                .await
                .unwrap();
            sources::update(&env.state, &src.id, patch()).await.unwrap();
            prop_assert!(std::fs::read_to_string(&path).unwrap() == new_text, "the update did not land");
            Ok(())
        })?;
    }
}

const PLAYLIST: &str = "#EXTM3U\n\
#EXTINF:-1 group-title=\"Drama\",Dark (2017) S01 E01\nhttp://h:8080/series/u/p/5001.mkv\n\
#EXTINF:-1 group-title=\"Action\",Heat (1995)\nhttp://h:8080/movie/u/p/1001.mkv\n\
#EXTINF:-1 group-title=\"News\",BBC One\nhttp://h:8080/u/p/7.ts\n";

async fn import_record(env: &Env, source_id: &str) -> (String, Option<String>) {
    let sid = source_id.to_string();
    env.state
        .db_call(move |c| {
            Ok(c.query_row(
                "SELECT r.sha256, a.value FROM m3u_raw r
                 LEFT JOIN app_state a ON a.key = 'm3u_import_version:' || r.source_id
                 WHERE r.source_id = ?1",
                params![sid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?)
        })
        .await
        .unwrap()
}

async fn startup_refreshed(env: &Env) -> Vec<String> {
    let r = schedule::startup(&env.state, &schedule::SystemClock, Duration::ZERO).await;
    assert!(r.failed.is_empty(), "{r:?}");
    r.refreshed
}

proptest! {
    #![proptest_config(cases(10))]

    /// 2a309d8a: the start-up pass re-imports, once, an M3U catalog that
    /// any older import version wrote (or that recorded none), whatever its
    /// auto-refresh setting, and records this version.
    #[test]
    fn start_up_re_imports_any_older_catalog_once(
        version in prop::option::of(0..IMPORT_VERSION),
        stale_sha in any::<bool>(),
        auto_refresh in any::<bool>(),
    ) {
        rt().block_on(async {
            let env = env().await;
            let src = add_text(&env.state, "Plus", PLAYLIST).await;
            prop_assert!(startup_refreshed(&env).await.is_empty(), "nothing to do yet");
            let sid = src.id.clone();
            env.state
                .db_call(move |c| {
                    match version {
                        Some(v) => c.execute(
                            "UPDATE app_state SET value = ?2 WHERE key = 'm3u_import_version:' || ?1",
                            params![sid, v.to_string()],
                        )?,
                        None => c.execute(
                            "DELETE FROM app_state WHERE key = 'm3u_import_version:' || ?1",
                            params![sid],
                        )?,
                    };
                    if stale_sha {
                        c.execute(STALE_SHA, params![sid])?;
                    }
                    c.execute(
                        "UPDATE sources SET auto_refresh = ?2 WHERE id = ?1",
                        params![sid, auto_refresh],
                    )?;
                    Ok(())
                })
                .await
                .unwrap();
            prop_assert_eq!(startup_refreshed(&env).await, vec![src.id.clone()]);
            let recorded = (playlist_sha(PLAYLIST.as_bytes()), Some(IMPORT_VERSION.to_string()));
            prop_assert_eq!(import_record(&env, &src.id).await, recorded);
            prop_assert!(startup_refreshed(&env).await.is_empty(), "only once");
            Ok(())
        })?;
    }
}

const PIN: &str = "2468";

proptest! {
    #![proptest_config(cases(10))]

    /// 2a309d8a: the import that groups a movie group's episodes into a
    /// series category gives it that group's hidden flag and parental lock,
    /// for any mix of groups.
    #[test]
    fn a_movie_groups_hidden_flag_and_lock_follow_its_episodes(
        groups in prop::collection::vec((any::<bool>(), any::<bool>()), 1..4),
    ) {
        rt().block_on(async {
            const SHOWS: [&str; 3] = ["Bluey", "Planet Earth", "Skins"];
            let mut text = String::from("#EXTM3U\n");
            for (g, show) in SHOWS.iter().enumerate().take(groups.len()) {
                for e in 1..=2 {
                    text.push_str(&episode(show, &format!("G{g}"), "p", (9000 + g * 10 + e) as u32, e).2);
                }
            }
            let env = env().await;
            let src = add_text(&env.state, "Plus", &text).await;
            for sql in [
                "DELETE FROM items WHERE source_id = ?1 AND content_type = 'series'",
                "DELETE FROM categories WHERE source_id = ?1 AND content_type = 'series'",
                STALE_SHA,
            ] {
                exec(&env, sql, &src.id).await;
            }
            let ids: Vec<String> = (0..groups.len()).map(|g| iptv_core::m3u::group_id(&format!("G{g}"))).collect();
            let (sid, rows) = (src.id.clone(), ids.iter().cloned().zip(groups.clone()).collect::<Vec<_>>());
            env.state
                .db_call(move |c| {
                    for (i, (id, (hidden, _))) in rows.into_iter().enumerate() {
                        c.execute(
                            "INSERT INTO categories (source_id, content_type, category_id, name, hidden, position, item_count)
                             VALUES (?1, 'movie', ?2, ?3, ?4, 9, 0)",
                            params![sid, id, format!("G{i}"), hidden],
                        )?;
                    }
                    Ok(())
                })
                .await
                .unwrap();
            for (id, (_, locked)) in ids.iter().zip(&groups) {
                if *locked {
                    let lock = json!({
                        "target": {
                            "sourceId": src.id, "contentType": "movie", "kind": "category",
                            "targetId": id, "name": "G",
                        },
                        "locked": true,
                        "pin": PIN,
                    });
                    call(&env, "parental.setLocked", lock).await;
                }
            }
            sources::refresh(env.state.clone(), &src.id).await.unwrap();
            let got = rows3(
                &env,
                "SELECT category_id, CAST(hidden AS TEXT), 'x' FROM categories
                 WHERE source_id = ?1 AND content_type = 'series'",
                &src.id,
            )
            .await
            .into_iter()
            .map(|[id, hidden, _]| (id, hidden == "1"))
            .collect::<BTreeMap<_, _>>();
            let want = ids.iter().cloned().zip(groups.iter().map(|g| g.0)).collect::<BTreeMap<_, _>>();
            prop_assert_eq!(got, want, "{:?}", groups);
            let locks = rows3(
                &env,
                "SELECT target_id, content_type, kind FROM parental_locks
                 WHERE source_id = ?1 AND kind = 'category' AND content_type = 'series'",
                &src.id,
            )
            .await
            .into_iter()
            .map(|[id, ..]| id)
            .collect::<BTreeSet<_>>();
            let want = ids
                .iter()
                .zip(&groups)
                .filter(|(_, g)| g.1)
                .map(|(id, _)| id.clone())
                .collect::<BTreeSet<_>>();
            prop_assert_eq!(locks, want, "{:?}", groups);
            Ok(())
        })?;
    }
}

proptest! {
    #![proptest_config(cases(16))]

    /// 2a309d8a: `catalog.item` gives every M3U movie the playlist's link
    /// and its own headers (none when the entry has none).
    #[test]
    fn catalog_item_gives_any_m3u_movie_its_link(
        movies in prop::collection::vec(
            ("[a-z]{3,10}", prop::option::of("[A-Za-z]{2,8}/[0-9]")),
            1..5,
        ),
    ) {
        rt().block_on(async {
            let mut text = String::from("#EXTM3U\n");
            let mut want = BTreeMap::new();
            for (i, (path, ua)) in movies.iter().enumerate() {
                let title = format!("Film {i} (19{:02})", 50 + i);
                let url = format!("http://h{i}.example/films/{path}.mp4");
                text.push_str(&format!("#EXTINF:-1 group-title=\"Films\",{title}\n"));
                if let Some(ua) = ua {
                    text.push_str(&format!("#EXTVLCOPT:http-user-agent={ua}\n"));
                }
                text.push_str(&format!("{url}\n"));
                let headers = ua.as_ref().map(|ua| json!({ "userAgent": ua }));
                want.insert(title, (url, headers));
            }
            let env = env().await;
            let src = add_text(&env.state, "Films", &text).await;
            let list = call(&env, "catalog.movies", json!({ "sourceId": src.id })).await;
            let items = list["items"].as_array().unwrap();
            prop_assert_eq!(items.len(), movies.len(), "{}", list);
            for m in items {
                let item = call(&env, "catalog.item", json!({ "ref": m["ref"] })).await;
                let (url, headers) = &want[m["title"].as_str().unwrap()];
                prop_assert_eq!(&item["url"], &json!(url), "{}", item);
                prop_assert_eq!(item.get("headers"), headers.as_ref(), "{}", item);
            }
            Ok(())
        })?;
    }
}
