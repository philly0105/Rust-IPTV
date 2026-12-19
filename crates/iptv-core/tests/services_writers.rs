//! The service index is derived data: rebuilding it must never make a write
//! the user asked for fail or wait long. A thread rebuilds the whole index
//! over and over, the way the background refresh after each import does,
//! while backups are restored (replace and merge), playlists are added,
//! refreshed and removed, and favourites, My List, watch progress and
//! settings are written in between. Every call must succeed, and once the
//! rebuilds stop the next `services.*` answer must match an index built
//! from scratch.

use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::services::index;
use iptv_core::{AppState, BroadcastSink};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Netflix films in each playlist: enough that rebuilding the pair keeps
/// the write lock for a good share of the time, so restores meet it.
const FILMS: i64 = 1500;

/// Invented titles in service-named groups: movies by their URL shape, and
/// one live group.
fn playlist(tag: &str) -> String {
    let mut text = String::from("#EXTM3U\n");
    for n in 1..=FILMS {
        text.push_str(&format!(
            "#EXTINF:-1 group-title=\"NETFLIX MOVIES\",Quillon {tag} {n} ({})\nhttp://127.0.0.1:9/movie/u/p/{tag}{n}.mkv\n",
            2000 + n % 25
        ));
    }
    for n in 1..=4 {
        text.push_str(&format!(
            "#EXTINF:-1 group-title=\"DISNEY+ MOVIES\",Marlow {tag} {n} (2019)\nhttp://127.0.0.1:9/movie/u/p/d{tag}{n}.mkv\n"
        ));
    }
    text.push_str(&format!(
        "#EXTINF:-1 tvg-id=\"on{tag}\" group-title=\"US| NETFLIX ON AIR\",On Air {tag}\nhttp://127.0.0.1:9/live/on{tag}.ts\n"
    ));
    text
}

fn manifest(tag: &str) -> String {
    json!({
        "kind": "iptvnator-playlist-backup",
        "version": 1,
        "playlists": [{
            "portalType": "m3u",
            "exportedId": format!("bk-{tag}"),
            "title": format!("Backup {tag}"),
            "autoRefresh": false,
            "source": { "kind": "url", "url": "http://127.0.0.1:9/backup.m3u", "rawM3u": playlist(tag) },
            "userState": { "favorites": [format!("http://127.0.0.1:9/live/on{tag}.ts")], "recentlyViewed": [] }
        }]
    })
    .to_string()
}

struct App {
    state: Arc<AppState>,
    router: RpcRouter,
    _dir: tempfile::TempDir,
}

impl App {
    /// A live and a movie ref of the source with this name.
    async fn refs_of(&self, name: &str) -> (Value, Value) {
        let name = name.to_string();
        self.state
            .db_call(move |c| {
                let source: String =
                    c.query_row("SELECT id FROM sources WHERE name = ?1", [&name], |r| r.get(0))?;
                let item = |ct: &str| -> iptv_core::CoreResult<Value> {
                    let id: String = c.query_row(
                        "SELECT item_id FROM items WHERE source_id = ?1 AND content_type = ?2 LIMIT 1",
                        [&source, ct],
                        |r| r.get(0),
                    )?;
                    Ok(json!({"sourceId": source, "contentType": ct, "itemId": id}))
                };
                Ok((item("live")?, item("movie")?))
            })
            .await
            .unwrap()
    }

    /// Calls a command and fails the test on an error or a long wait.
    async fn call(&self, method: &str, args: Value, slowest: &mut Duration) -> Value {
        let started = Instant::now();
        let out = self
            .router
            .dispatch(self.state.clone(), method, args)
            .await
            .unwrap_or_else(|e| panic!("{method} failed while the index rebuilt: {}", e.message));
        *slowest = (*slowest).max(started.elapsed());
        out
    }
}

/// Forces every pair to rebuild, then refreshes, as the background refresh
/// after an import does.
fn rebuild_everything(conn: &mut rusqlite::Connection) -> iptv_core::CoreResult<()> {
    let _long = iptv_core::db::long_write();
    conn.execute("DELETE FROM service_index_state", [])?;
    index::refresh(conn)?;
    Ok(())
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn rebuilds_never_fail_or_stall_restores_imports_or_user_writes() {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(4096);
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    iptv_core::m3u::init(state.clone()).await.unwrap();
    let a = App {
        state,
        router: build_router(),
        _dir: dir,
    };
    let mut slowest = Duration::ZERO;
    let anchor = a
        .call(
            "sources.add",
            json!({"kind": "m3u", "name": "Anchor", "m3u": {"origin": "text", "text": playlist("a")}}),
            &mut slowest,
        )
        .await;
    assert_eq!(anchor["name"], "Anchor");

    // The rebuilder: one pooled connection, rebuilding the whole index
    // back to back until told to stop.
    let stop = Arc::new(AtomicBool::new(false));
    let rebuilds = Arc::new(AtomicUsize::new(0));
    let rebuilder = {
        let (state, stop, rebuilds) = (a.state.clone(), stop.clone(), rebuilds.clone());
        std::thread::spawn(move || -> iptv_core::CoreResult<()> {
            let mut conn = state.conn()?;
            while !stop.load(Ordering::SeqCst) {
                rebuild_everything(&mut conn)?;
                rebuilds.fetch_add(1, Ordering::SeqCst);
                std::thread::sleep(Duration::from_millis(1));
            }
            Ok(())
        })
    };
    while rebuilds.load(Ordering::SeqCst) == 0 {
        tokio::time::sleep(Duration::from_millis(1)).await;
    }

    const ROUNDS: usize = 8;
    for round in 0..ROUNDS {
        let tag = format!("r{round}");
        let seen = rebuilds.load(Ordering::SeqCst);
        a.call(
            "backup.import",
            json!({"json": manifest(&tag), "mode": "replace"}),
            &mut slowest,
        )
        .await;
        let (live_ref, movie_ref) = a.refs_of(&format!("Backup {tag}")).await;
        a.call(
            "favorites.toggle",
            json!({"ref": live_ref, "snapshot": {"title": "On Air", "contentType": "live"}}),
            &mut slowest,
        )
        .await;
        a.call(
            "watchlist.toggle",
            json!({"ref": movie_ref, "snapshot": {"title": "Quillon", "contentType": "movie"}}),
            &mut slowest,
        )
        .await;
        a.call(
            "positions.set",
            json!({"ref": movie_ref, "positionSeconds": 60 + round, "durationSeconds": 3600}),
            &mut slowest,
        )
        .await;
        a.call(
            "settings.update",
            json!({"patch": {"englishOnly": round % 2 == 0}}),
            &mut slowest,
        )
        .await;
        let added = a
            .call(
                "sources.add",
                json!({"kind": "m3u", "name": format!("Added {tag}"), "m3u": {"origin": "text", "text": playlist(&format!("x{round}"))}}),
                &mut slowest,
            )
            .await;
        let added_id = added["id"].as_str().unwrap().to_string();
        a.call("sources.refresh", json!({"id": added_id}), &mut slowest)
            .await;
        a.call(
            "backup.import",
            json!({"json": manifest(&format!("m{round}")), "mode": "merge"}),
            &mut slowest,
        )
        .await;
        a.call("sources.remove", json!({"id": added_id}), &mut slowest)
            .await;
        // Writers go first, so a round can outrun the rebuilder: each round
        // waits for a rebuild that ran beside its writes before the next.
        let waited = Instant::now();
        while rebuilds.load(Ordering::SeqCst) <= seen {
            assert!(
                waited.elapsed() < Duration::from_secs(10),
                "the rebuilder stalled"
            );
            tokio::time::sleep(Duration::from_millis(1)).await;
        }
    }

    stop.store(true, Ordering::SeqCst);
    rebuilder
        .join()
        .unwrap()
        .expect("a rebuild failed while other writers ran");
    let rebuilt = rebuilds.load(Ordering::SeqCst);
    eprintln!("{rebuilt} rebuilds beside the writes; slowest call {slowest:?}");
    assert!(
        rebuilt > ROUNDS,
        "only {rebuilt} rebuilds ran beside the writes"
    );
    assert!(
        slowest < Duration::from_secs(10),
        "a call waited {slowest:?} on the index"
    );

    // A rebuild that lost a race leaves no stale answer behind: the next
    // call answers from a current index, the same as one built afresh.
    let mut ignore = Duration::ZERO;
    let list = a.call("services.list", json!({}), &mut ignore).await;
    let fresh = a.state.db_call(|c| index::is_fresh(c)).await.unwrap();
    assert!(fresh, "services.list answered from a stale index");
    a.state
        .db_call(|c| {
            c.execute_batch("DELETE FROM service_index_state; DELETE FROM service_index_meta;")?;
            index::refresh(c)?;
            Ok(())
        })
        .await
        .unwrap();
    let scratch = a.call("services.list", json!({}), &mut ignore).await;
    assert_eq!(list, scratch);
    let netflix = list
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["id"] == "netflix")
        .unwrap_or_else(|| panic!("no Netflix tab: {list}"));
    // The merge restores join the replaced source (same playlist address),
    // so the last replace's Netflix films are what is left.
    assert_eq!(netflix["movies"], FILMS, "{list}");
}
