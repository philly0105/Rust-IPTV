//! What a guide refresh writes over a stored guide: nothing when the feed
//! sends the bytes the guide came from, and in every case the rows and the
//! search index a first import of the same document would store.

use axum::http::header;
use axum::response::IntoResponse;
use iptv_core::epg::ingest::{ingest_reader, keep_same_body, IngestStats};
use iptv_core::epg::store;
use iptv_core::epg::xmltv::Window;
use iptv_core::epg::{self, search};
use iptv_core::{AppEvent, AppState, BroadcastSink};
use parking_lot::Mutex;
use rusqlite::Connection;
use std::collections::BTreeSet;
use std::fmt::Write as _;
use std::sync::Arc;

const DAY: i64 = 86_400;
/// A fixed "now" for the tests that move the import window.
const NOW: i64 = 1_800_000_000;
const URL: &str = "http://guide.example/a.xml";

fn ts(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0)
        .unwrap()
        .format("%Y%m%d%H%M%S +0000")
        .to_string()
}

fn prog(channel: &str, start: i64, stop: i64, title: &str) -> String {
    format!(
        "<programme channel=\"{channel}\" start=\"{}\" stop=\"{}\"><title>{title}</title><desc>About {title}</desc></programme>",
        ts(start),
        ts(stop)
    )
}

fn doc(programmes: &[String]) -> String {
    let mut x = String::from("<tv>");
    for c in ["a", "b"] {
        let _ = write!(
            x,
            "<channel id=\"{c}\"><display-name>{c}</display-name></channel>"
        );
    }
    x.push_str(&programmes.concat());
    x.push_str("</tv>");
    x
}

fn db() -> (tempfile::TempDir, Connection) {
    let dir = tempfile::tempdir().unwrap();
    let pool = iptv_core::db::open_and_migrate(&dir.path().join("t.db")).unwrap();
    drop(pool);
    let conn = Connection::open(dir.path().join("t.db")).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
    (dir, conn)
}

fn add_feed(conn: &Connection, url: &str) {
    conn.execute("INSERT OR IGNORE INTO epg_sources(url) VALUES (?1)", [url])
        .unwrap();
}

fn import(conn: &mut Connection, url: &str, xml: &str, window: Window) -> IngestStats {
    let reader = std::io::Cursor::new(xml.as_bytes().to_vec());
    ingest_reader(conn, url, reader, window, None, &mut |_, _| {}).unwrap()
}

/// An import as a refresh does it, remembered under the hash `sha`.
fn import_as(conn: &mut Connection, url: &str, xml: &str, sha: &str, window: Window) {
    add_feed(conn, url);
    let stats = import(conn, url, xml, window);
    store::remember_body(conn, url, sha, window, stats.next_start).unwrap();
}

type Row = (
    String,
    String,
    i64,
    i64,
    String,
    Option<String>,
    Option<String>,
    Option<String>,
);

type Channel = (String, String, String, Option<String>);
type Guide = (Vec<Row>, Vec<Channel>);

/// Every stored programme and guide channel, without rowids.
fn guide(conn: &Connection) -> Guide {
    let rows = conn
        .prepare(
            "SELECT epg_url, channel_id, start, stop, title, description, category, icon
             FROM epg_programs ORDER BY epg_url, channel_id, start",
        )
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                r.get(1)?,
                r.get(2)?,
                r.get(3)?,
                r.get(4)?,
                r.get(5)?,
                r.get(6)?,
                r.get(7)?,
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let channels = conn
        .prepare("SELECT epg_url, channel_id, display_name, icon FROM epg_channels ORDER BY epg_url, channel_id")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    (rows, channels)
}

/// The counts on the feed rows are right, and the search index is current
/// and holds exactly the stored programmes, in (start, feed) order, each
/// found by every word of its title and by no other.
fn check_index(conn: &Connection) {
    let wrong_counts: i64 = conn
        .query_row(
            "SELECT count(*) FROM epg_sources s
             WHERE program_count <> (SELECT count(*) FROM epg_programs WHERE epg_url = s.url)
                OR channel_count <> (SELECT count(*) FROM epg_channels WHERE epg_url = s.url)",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(wrong_counts, 0, "counts");
    let check: String = conn
        .query_row("PRAGMA integrity_check(1)", [], |r| r.get(0))
        .unwrap();
    assert_eq!(check, "ok");
    let set = search::current_set(conn).unwrap().expect("index current");
    let (rows, fts) = (set.rows(), set.fts());
    let (listed, matching, stored, unordered): (i64, i64, i64, i64) = conn
        .query_row(
            &format!(
                "SELECT (SELECT count(*) FROM {rows}),
                        (SELECT count(*) FROM {rows} r JOIN epg_programs p ON p.rowid = r.prog
                           JOIN epg_sources s ON s.url = p.epg_url
                         WHERE p.start = r.start AND p.stop = r.stop AND p.channel_id = r.channel_id AND s.rowid = r.feed),
                        (SELECT count(*) FROM epg_programs),
                        (SELECT count(*) FROM (SELECT start, feed, lag(start) OVER (ORDER BY id) ps, lag(feed) OVER (ORDER BY id) pf
                                               FROM {rows}) WHERE (ps, pf) > (start, feed))"
            ),
            [],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
        )
        .unwrap();
    assert_eq!((listed, matching, unordered), (stored, stored, 0));
    let titles: Vec<(i64, BTreeSet<String>)> = conn
        .prepare("SELECT rowid, title FROM epg_programs ORDER BY rowid")
        .unwrap()
        .query_map([], |r| {
            Ok((
                r.get(0)?,
                search::words(&search::fold(&r.get::<_, String>(1)?))
                    .into_iter()
                    .collect(),
            ))
        })
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    let mut words: BTreeSet<&String> = titles.iter().flat_map(|t| &t.1).collect();
    let gone = "gone".to_string();
    words.insert(&gone);
    let mut hits = conn
        .prepare(&format!(
            "SELECT r.prog FROM {fts} f JOIN {rows} r ON r.id = f.rowid WHERE {fts} MATCH ?1 ORDER BY r.prog"
        ))
        .unwrap();
    for w in words {
        let found: Vec<i64> = hits
            .query_map([format!("\"{w}\"")], |r| r.get(0))
            .unwrap()
            .collect::<Result<_, _>>()
            .unwrap();
        let want: Vec<i64> = titles
            .iter()
            .filter(|t| t.1.contains(w))
            .map(|t| t.0)
            .collect();
        assert_eq!(found, want, "hits of {w:?}");
    }
}

/// The guide a first import of these feeds stores.
fn fresh(feeds: &[(&str, &str)], window: Window) -> Guide {
    let (_dir, mut conn) = db();
    for (url, xml) in feeds {
        add_feed(&conn, url);
        import(&mut conn, url, xml, window);
    }
    guide(&conn)
}

/// 60 half hours on two channels around `NOW`, the first one 3 days back.
fn long_doc() -> String {
    let mut p = Vec::new();
    for c in ["a", "b"] {
        for i in 0..60 {
            let start = NOW - 3 * DAY + i * 2 * 3600;
            p.push(prog(c, start, start + 1800, &format!("Show {i}")));
        }
        // Still running long after its neighbours ended.
        p.push(prog(c, NOW - 3 * DAY + 60, NOW + DAY, "Marathon"));
    }
    doc(&p)
}

#[test]
fn a_kept_guide_loses_what_a_full_import_leaves_out() {
    let (_dir, mut conn) = db();
    let other = "http://guide.example/b.xml";
    let xml = long_doc();
    let w0 = Window::around(NOW);
    import_as(&mut conn, other, &xml, "other", w0);
    import_as(&mut conn, URL, &xml, "h", w0);
    // The other feed keeps its old programmes until its own refresh.
    for hours in [0, 12, 24, 25] {
        let w = Window::around(NOW + hours * 3600);
        let kept = keep_same_body(&mut conn, URL, "h", w, Some("e")).expect("kept");
        assert!(kept.not_modified);
        let want = fresh(&[(URL, &xml)], w);
        let (rows, channels) = guide(&conn);
        let mine: Vec<Row> = rows.iter().filter(|r| r.0 == URL).cloned().collect();
        assert_eq!(mine, want.0, "{hours} h later");
        assert_eq!(kept.programs, want.0.len() as u64);
        assert_eq!(channels.iter().filter(|c| c.0 == URL).count(), 2);
        assert_eq!(rows.len() - mine.len(), fresh(&[(other, &xml)], w0).0.len());
        check_index(&conn);
    }
}

/// More ended programmes than one transaction takes.
#[test]
fn trimming_goes_on_past_one_batch() {
    let (_dir, mut conn) = db();
    let n = 2 * store::BATCH as i64;
    let mut p: Vec<String> = (0..n)
        .map(|i| prog("a", NOW - DAY + i, NOW - DAY + i + 60, "Old"))
        .collect();
    p.push(prog("a", NOW + 3 * DAY, NOW + 3 * DAY + 60, "New"));
    import_as(&mut conn, URL, &doc(&p), "h", Window::around(NOW));
    let w = Window::around(NOW + 2 * DAY);
    let kept = keep_same_body(&mut conn, URL, "h", w, None).unwrap();
    assert_eq!(kept.programs, 1);
    assert_eq!(guide(&conn), fresh(&[(URL, &doc(&p))], w));
    check_index(&conn);
}

/// A missing search index (a crash before its build, an upgrade from an
/// older layout) is built, as an import does.
#[test]
fn a_kept_guide_gets_its_missing_index() {
    let (_dir, mut conn) = db();
    let w = Window::around(NOW);
    import_as(&mut conn, URL, &long_doc(), "h", w);
    for marker in [None, Some("folded-2")] {
        search::invalidate_index(&conn).unwrap();
        if let Some(m) = marker {
            conn.execute(
                "INSERT INTO app_state(key, value, updated_at) VALUES (?1, ?2, '')",
                [search::INDEX_MARKER, m],
            )
            .unwrap();
        }
        assert!(!search::index_ready(&conn).unwrap());
        assert!(keep_same_body(&mut conn, URL, "h", w, None).is_some());
        check_index(&conn);
    }
}

/// A damaged search index cannot be kept in step: the feed is imported, which
/// writes a new one.
#[test]
fn a_damaged_index_leads_to_an_import() {
    let (_dir, mut conn) = db();
    let xml = long_doc();
    import_as(&mut conn, URL, &xml, "h", Window::around(NOW));
    let before = guide(&conn);
    let fts = search::current_set(&conn).unwrap().unwrap().fts();
    conn.execute_batch(&format!("DELETE FROM {fts}_data"))
        .unwrap();
    let w = Window::around(NOW + DAY);
    assert!(keep_same_body(&mut conn, URL, "h", w, None).is_none());
    assert_eq!(guide(&conn), before, "nothing half done");
    import(&mut conn, URL, &xml, w);
    assert_eq!(guide(&conn), fresh(&[(URL, &xml)], w));
    check_index(&conn);
}

/// The same bytes are imported again whenever that would store something
/// else, or it is not certain what is stored.
#[test]
fn the_same_bytes_are_imported_again_when_it_matters() {
    let w = Window::around(NOW);
    // Starts 14 days and an hour ahead: outside the window for an hour.
    let far = NOW + 14 * DAY + 3600;
    let xml = doc(&[
        prog("a", NOW, NOW + 60, "Now"),
        prog("a", far, far + 60, "Far"),
        prog("a", far + DAY, far + DAY + 60, "Farther"),
    ]);
    let kept = |change: &str, window: Window, sha: &str| {
        let (_dir, mut conn) = db();
        import_as(&mut conn, URL, &xml, "h", w);
        conn.execute_batch(change).unwrap();
        keep_same_body(&mut conn, URL, sha, window, None).is_some()
    };
    assert!(kept("", w, "h"));
    assert!(!kept("", w, "other"), "other bytes");
    assert!(kept("", Window::around(NOW + 3599), "h"));
    assert!(
        !kept("", Window::around(NOW + 3600), "h"),
        "a programme entered the window"
    );
    assert!(
        !kept("", Window::around(NOW - 1), "h"),
        "the clock went back: what was left out as past may be wanted"
    );
    for (change, why) in [
        ("UPDATE epg_bodies SET version = 'older'", "another build"),
        (
            "UPDATE epg_sources SET last_fetch_at = '2020-01-01T00:00:00Z'",
            "refreshed by a build that does not know epg_bodies",
        ),
        ("DELETE FROM epg_programs WHERE title = 'Now'", "rows missing"),
        ("DELETE FROM epg_channels WHERE channel_id = 'a'", "channels missing"),
        (
            "UPDATE epg_bodies SET import_min_stop = import_min_stop - 7 * 86400",
            "imported a week ago",
        ),
        ("DELETE FROM epg_bodies", "a crash before it was remembered"),
        ("DELETE FROM epg_sources", "removed"),
        (
            "DELETE FROM epg_sources; INSERT INTO epg_sources(url) VALUES ('http://guide.example/a.xml')",
            "removed and added again",
        ),
    ] {
        assert!(!kept(change, w, "h"), "{why}");
    }
    let (_dir, mut conn) = db();
    import_as(&mut conn, URL, &xml, "h", w);
    store::clear_all(&mut conn).unwrap();
    assert!(
        !store::same_body(&conn, URL, "h", w).unwrap(),
        "guide cleared"
    );
    // An import forgets the download before it in its own transaction.
    import(&mut conn, URL, &doc(&[prog("a", NOW, NOW + 60, "B")]), w);
    assert!(!store::same_body(&conn, URL, "h", w).unwrap());
}

// ---------------------------------------------------------------------------
// Whole refreshes against a stub server
// ---------------------------------------------------------------------------

struct Stub {
    url: String,
    /// (status, etag, body) of every reply.
    reply: Arc<Mutex<(u16, &'static str, Vec<u8>)>>,
    state: Arc<AppState>,
    events: tokio::sync::broadcast::Receiver<AppEvent>,
    _tmp: tempfile::TempDir,
}

impl Stub {
    async fn new() -> Self {
        let reply = Arc::new(Mutex::new((200, "\"1\"", Vec::new())));
        let r = reply.clone();
        let serve = move || {
            let (status, etag, body) = r.lock().clone();
            let status = axum::http::StatusCode::from_u16(status).unwrap();
            async move { (status, [(header::ETAG, etag)], body).into_response() }
        };
        let app = axum::Router::new()
            .route("/a.xml", axum::routing::get(serve.clone()))
            .route("/b.xml", axum::routing::get(serve));
        let listener = tokio::net::TcpListener::bind(("127.0.0.1", 0))
            .await
            .unwrap();
        let url = format!("http://{}/a.xml", listener.local_addr().unwrap());
        tokio::spawn(async move { axum::serve(listener, app).await });
        let tmp = tempfile::tempdir().unwrap();
        let (sink, events) = BroadcastSink::channel(4096);
        let state = AppState::new(tmp.path().join("data"), Arc::new(sink), false)
            .await
            .unwrap();
        state.settings.write().epg_urls = vec![url.clone(), url.replace("a.xml", "b.xml")];
        Self {
            url,
            reply,
            _tmp: tmp,
            state,
            events,
        }
    }

    fn send(&self, etag: &'static str, body: impl Into<Vec<u8>>) {
        *self.reply.lock() = (200, etag, body.into());
    }

    async fn refresh(&self) -> iptv_core::CoreResult<IngestStats> {
        epg::refresh_now(self.state.clone(), &self.url).await
    }

    async fn row(&self) -> store::SourceRow {
        let url = self.url.clone();
        self.state
            .db_call(move |c| store::source_row(c, &url))
            .await
            .unwrap()
            .unwrap()
    }

    /// (programme rowid sum, title of the first).
    async fn stored(&self) -> (i64, String) {
        self.state
            .db_call(|c| {
                Ok(c.query_row(
                    "SELECT coalesce(sum(rowid), 0), coalesce(min(title), '') FROM epg_programs",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )?)
            })
            .await
            .unwrap()
    }
}

fn today(title: &str) -> String {
    let now = chrono::Utc::now().timestamp();
    doc(&[prog("a", now, now + 3600, title)])
}

#[tokio::test]
async fn a_feed_sent_again_with_the_same_bytes_is_not_imported() {
    let mut s = Stub::new().await;
    s.send("\"1\"", today("One"));
    let first = s.refresh().await.unwrap();
    assert!(!first.not_modified);
    let body = s.reply.lock().2.clone();
    s.send("\"2\"", body.clone());
    while s.events.try_recv().is_ok() {}
    let again = s.refresh().await.unwrap();
    assert!(again.not_modified);
    assert_eq!((again.programs, again.channels), (1, 2));
    let row = s.row().await;
    assert_eq!((row.status.as_str(), row.error), ("ok", None));
    assert_eq!(row.etag.as_deref(), Some("\"2\""), "the reply's etag");
    // Clients keep their guide windows, as after a 304.
    while let Ok(e) = s.events.try_recv() {
        assert!(e.kind != "epg.changed" || e.payload["reason"] == "status");
        assert!(e.payload["phase"] != "parsing" && e.payload["phase"] != "saving");
    }
    // No download is left behind.
    let left = std::fs::read_dir(s.state.data_dir.join("tmp"))
        .unwrap()
        .count();
    assert_eq!(left, 0);

    // A failed refresh keeps the guide; the same bytes after it clear the error.
    *s.reply.lock() = (404, "\"3\"", Vec::new());
    s.refresh().await.unwrap_err();
    assert_eq!(s.row().await.status, "error");
    s.send("\"4\"", body[..body.len() - 20].to_vec());
    s.refresh().await.unwrap_err();
    s.send("\"4\"", body.clone());
    assert!(s.refresh().await.unwrap().not_modified);
    let row = s.row().await;
    assert_eq!((row.status.as_str(), row.error), ("ok", None));

    // Another url is another feed, whatever it sends.
    let b = s.url.replace("a.xml", "b.xml");
    let other = epg::refresh_now(s.state.clone(), &b).await.unwrap();
    assert!(!other.not_modified);

    // Other bytes, and then the first ones again, are imported.
    s.send("\"5\"", today("Two"));
    assert!(!s.refresh().await.unwrap().not_modified);
    s.send("\"6\"", body);
    assert!(!s.refresh().await.unwrap().not_modified);
    s.state
        .db_call(|c| {
            check_index(c);
            Ok(())
        })
        .await
        .unwrap();
}

/// A feed read with a warning reports it at each refresh.
#[tokio::test]
async fn an_unreadable_feed_keeps_its_warning() {
    let s = Stub::new().await;
    let now = chrono::Utc::now().timestamp();
    let bad = "<programme channel=\"a\" start=\"soon\"><title>x</title></programme>".to_string();
    s.send(
        "\"1\"",
        doc(&[prog("a", now, now + 60, "One"), bad.clone(), bad]),
    );
    for _ in 0..2 {
        let stats = s.refresh().await.unwrap();
        assert!(!stats.not_modified);
        assert_eq!(s.row().await.error.as_deref(), Some("epg_unreadable:2:3"));
    }
}

/// Clearing the guide and refreshing brings it back from the same bytes.
#[tokio::test]
async fn a_cleared_guide_comes_back_from_the_same_bytes() {
    let s = Stub::new().await;
    s.send("\"1\"", today("One"));
    s.refresh().await.unwrap();
    s.state
        .db_call(|c| store::clear_all(c).map(|_| ()))
        .await
        .unwrap();
    assert_eq!(s.stored().await.0, 0);
    assert!(!s.refresh().await.unwrap().not_modified);
    assert_eq!(s.stored().await.1, "One");
}

/// The guide can be cleared while a refresh is about to keep it (an index
/// build in between takes a while): it is imported then, and the cleared etag
/// stays away, or the server would answer 304 and leave the guide empty.
#[test]
fn a_guide_cleared_while_it_is_kept_is_imported() {
    let window = Window::around(NOW);
    let xml = doc(&[prog("a", NOW, NOW + 3600, "News")]);
    let (_dir, mut conn) = db();
    import_as(&mut conn, URL, &xml, "h", window);
    assert!(store::same_body(&conn, URL, "h", window).unwrap());
    store::clear_all(&mut conn).unwrap();
    search::refresh_index(&mut conn);
    assert!(store::trim_ended(&mut conn, URL, window.min_stop).unwrap());
    assert!(!store::mark_same_body(&mut conn, URL, window, Some("e")).unwrap());
    let etag: Option<String> = conn
        .query_row("SELECT etag FROM epg_sources WHERE url = ?1", [URL], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(etag, None);
}

/// A channel's time shift is added when the guide is read, so a change of it
/// shows after a refresh that kept the stored rows.
#[tokio::test]
async fn a_time_shift_applies_to_a_kept_guide() {
    let s = Stub::new().await;
    s.send("\"1\"", today("One"));
    s.refresh().await.unwrap();
    s.state
        .db_call(|c| {
            c.execute(
                "INSERT INTO sources(id, kind, name, config_json) VALUES ('s', 'm3u', 'S', '{}')",
                [],
            )?;
            c.execute(
                "INSERT INTO epg_channel_map(source_id, content_type, item_id, epg_channel_id) VALUES ('s', 'live', '1', 'a')",
                [],
            )?;
            Ok(())
        })
        .await
        .unwrap();
    let item = serde_json::json!({"sourceId": "s", "contentType": "live", "itemId": "1"});
    let router = iptv_core::rpc::build_router();
    let now = chrono::Utc::now().timestamp();
    let ask = serde_json::json!({"ref": item, "from": ts_rfc(now - DAY), "to": ts_rfc(now + DAY)});
    let start = |v: serde_json::Value| {
        chrono::DateTime::parse_from_rfc3339(v[0]["start"].as_str().unwrap())
            .unwrap()
            .timestamp()
    };
    let before = router
        .dispatch(s.state.clone(), "epg.programs", ask.clone())
        .await
        .unwrap();
    router
        .dispatch(
            s.state.clone(),
            "epg.setChannelShift",
            serde_json::json!({"ref": item, "minutes": 90}),
        )
        .await
        .unwrap();
    assert!(s.refresh().await.unwrap().not_modified);
    let after = router
        .dispatch(s.state.clone(), "epg.programs", ask)
        .await
        .unwrap();
    assert_eq!(start(after), start(before) + 90 * 60);
}

fn ts_rfc(t: i64) -> String {
    chrono::DateTime::from_timestamp(t, 0).unwrap().to_rfc3339()
}
