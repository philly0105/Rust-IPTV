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
    store::remember_body(conn, url, sha, stats.next_start).unwrap();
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

// ---------------------------------------------------------------------------
// Refreshes that write only what differs
// ---------------------------------------------------------------------------

/// One `<programme>` as the feed lists it.
#[derive(Clone)]
struct Listed {
    channel: u32,
    start: i64,
    stop: Option<i64>,
    title: String,
    desc: Option<String>,
    category: Option<&'static str>,
}

fn write_feed(channels: u32, programmes: &[Listed], stamp: u32) -> String {
    let mut x = format!("<tv date=\"{stamp}\">");
    for c in 0..channels {
        let _ = write!(
            x,
            "<channel id=\"c{c}\"><display-name>Channel {c}</display-name></channel>"
        );
    }
    for p in programmes {
        let _ = write!(
            x,
            "<programme channel=\"c{}\" start=\"{}\"",
            p.channel,
            ts(p.start)
        );
        if let Some(stop) = p.stop {
            let _ = write!(x, " stop=\"{}\"", ts(stop));
        }
        let _ = write!(x, "><title>{}</title>", p.title);
        if let Some(d) = &p.desc {
            let _ = write!(x, "<desc>{d}</desc>");
        }
        if let Some(c) = p.category {
            let _ = write!(x, "<category>{c}</category>");
        }
        x.push_str("</programme>");
    }
    x.push_str("</tv>");
    x
}

/// Random refreshes of three overlapping feeds, each compared with a first
/// import of the same documents: titles, descriptions, categories, stops and
/// starts that move, days that roll on, channels that come and go, repeated
/// and overlapping slots, another order, feeds that shrink to nothing and
/// come back, and feeds that did not change.
#[test]
fn any_refresh_stores_what_a_first_import_would() {
    use rand::{rngs::StdRng, seq::SliceRandom, Rng, SeedableRng};
    const WORDS: [&str; 7] = ["Néws", "sport", "ΕΛΛΆΔΑ", "film", "quiz", "late", "show"];
    let mut rng = StdRng::seed_from_u64(20_261_227);
    let title = |rng: &mut StdRng| {
        format!(
            "{} {}",
            WORDS[rng.gen_range(0..7)],
            WORDS[rng.gen_range(0..7)]
        )
    };
    let urls = [
        URL,
        "http://guide.example/b.xml",
        "http://guide.example/c.xml",
    ];
    let (_dir, mut conn) = db();
    for u in urls {
        add_feed(&conn, u);
    }
    let mut now = NOW;
    let mut feeds: Vec<(u32, Vec<Listed>)> = vec![(8, Vec::new()); 3];
    let mut docs = [String::new(), String::new(), String::new()];
    let mut windows = [Window::around(now); 3];
    let mut last: Vec<Vec<Row>> = vec![Vec::new(); 3];
    for round in 0..160u32 {
        let f = if round < 3 {
            round as usize
        } else {
            rng.gen_range(0..3)
        };
        now += [0, 60, 6 * 3600, DAY][rng.gen_range(0..4)];
        let (channels, list) = &mut feeds[f];
        let fresh_programme = |rng: &mut StdRng, now: i64| {
            let start = now / 1800 * 1800 + rng.gen_range(-150..700) * 1800;
            Listed {
                channel: rng.gen_range(0..8),
                start,
                stop: rng
                    .gen_bool(0.9)
                    .then(|| start + rng.gen_range(1..5) * 1500),
                title: title(rng),
                desc: rng.gen_bool(0.7).then(|| title(rng)),
                category: rng.gen_bool(0.3).then_some("News"),
            }
        };
        if list.len() < 50 {
            for _ in 0..300 {
                let p = fresh_programme(&mut rng, now);
                list.push(p);
            }
        }
        for _ in 0..rng.gen_range(1..4) {
            if list.is_empty() {
                break;
            }
            let share = [0.01, 0.1, 0.8][rng.gen_range(0..3)];
            match rng.gen_range(0..12) {
                0 => {}
                1 => {
                    for p in list.iter_mut() {
                        if rng.gen_bool(share) {
                            p.title = title(&mut rng);
                        }
                    }
                }
                2 => {
                    for p in list.iter_mut() {
                        if rng.gen_bool(share) {
                            p.desc = rng.gen_bool(0.8).then(|| title(&mut rng));
                            p.category = rng.gen_bool(0.5).then_some("Film");
                        }
                    }
                }
                // An evening runs late on some channels.
                3 | 4 => {
                    let late: u32 = rng.gen();
                    for p in list.iter_mut() {
                        if late >> p.channel & 1 == 1 && p.start > now {
                            p.start += 300;
                            p.stop = p.stop.map(|s| s + 300);
                        }
                    }
                }
                // Only a stop moves: slots overlap or leave gaps.
                5 => {
                    for p in list.iter_mut() {
                        if rng.gen_bool(share) {
                            p.stop = p.stop.map(|s| s + 900);
                        }
                    }
                }
                // The feed rolls on: the past goes, new programmes come.
                6 | 7 => {
                    list.retain(|p| p.start > now - DAY);
                    for _ in 0..rng.gen_range(0..80) {
                        let p = fresh_programme(&mut rng, now);
                        list.push(p);
                    }
                }
                8 => list.shuffle(&mut rng),
                9 => {
                    let gone = rng.gen_range(0..8);
                    list.retain(|p| p.channel != gone);
                    *channels = rng.gen_range(1..9);
                }
                // Slots listed twice, the repeat somewhere later or before.
                10 => {
                    for _ in 0..20 {
                        let mut p = list[rng.gen_range(0..list.len())].clone();
                        if rng.gen_bool(0.7) {
                            p.title = title(&mut rng);
                            p.stop = p.stop.map(|s| s + 600);
                        }
                        let at = rng.gen_range(0..=list.len());
                        list.insert(at, p);
                    }
                }
                _ => list.truncate(rng.gen_range(0..3)),
            }
        }
        docs[f] = write_feed(*channels, list, round);
        windows[f] = Window::around(now);
        let stats = import(&mut conn, urls[f], &docs[f], windows[f]);

        let (_d, mut alone) = db();
        add_feed(&alone, urls[f]);
        let want = import(&mut alone, urls[f], &docs[f], windows[f]);
        assert_eq!(stats, want, "round {round}");
        let (want_rows, want_channels) = guide(&alone);
        last[f] = want_rows;
        let (rows, stored_channels) = guide(&conn);
        assert_eq!(rows, last.concat(), "round {round}");
        let mine: Vec<_> = stored_channels
            .into_iter()
            .filter(|c| c.0 == urls[f])
            .collect();
        assert_eq!(mine, want_channels, "round {round}");
        check_index(&conn);
    }
}

fn rowids(conn: &Connection) -> Vec<(i64, String)> {
    conn.prepare("SELECT rowid, title FROM epg_programs ORDER BY rowid")
        .unwrap()
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

/// Stored programmes the feed still lists keep their rows, and the search
/// index is built again only when a programme changed.
#[test]
fn only_what_differs_is_written() {
    let (_dir, mut conn) = db();
    add_feed(&conn, URL);
    let w = Window::around(NOW);
    let p = |i: i64, title: &str| prog("a", NOW + i * 60, NOW + i * 60 + 60, title);
    let list = |second: &str| -> Vec<String> {
        vec![p(0, "Zero"), p(1, second), p(2, "Two"), p(3, "Three")]
    };
    import(&mut conn, URL, &doc(&list("One")), w);
    let before = rowids(&conn);
    let stamp = |conn: &Connection| -> String {
        conn.query_row(
            "SELECT value FROM app_state WHERE key = 'epg_search_guide'",
            [],
            |r| r.get(0),
        )
        .unwrap()
    };
    let index = stamp(&conn);
    // The time of its making is all that differs.
    let again = format!("<!-- made at noon -->{}", doc(&list("One")));
    import(&mut conn, URL, &again, w);
    assert_eq!(rowids(&conn), before);
    assert_eq!(stamp(&conn), index, "the index was built again");
    check_index(&conn);

    import(&mut conn, URL, &doc(&list("Other")), w);
    let after = rowids(&conn);
    assert_eq!(after.len(), 4);
    let kept = before.iter().filter(|r| after.contains(r)).count();
    assert_eq!(kept, 3, "{before:?} {after:?}");
    check_index(&conn);

    // Rows went missing behind the app's back: the whole feed is written.
    conn.execute("DELETE FROM epg_programs WHERE title = 'Two'", [])
        .unwrap();
    import(&mut conn, URL, &doc(&list("Other")), w);
    assert_eq!(guide(&conn), fresh(&[(URL, &doc(&list("Other")))], w));
    check_index(&conn);
}

/// Counts the deleted programmes titled 'Always' in the table `gone`.
fn count_deletes(conn: &Connection) {
    conn.execute_batch(
        "CREATE TABLE gone(n INTEGER);
         CREATE TRIGGER count_gone AFTER DELETE ON epg_programs WHEN old.title = 'Always'
         BEGIN INSERT INTO gone VALUES (1); END;",
    )
    .unwrap();
}

fn take_deletes(conn: &Connection) -> i64 {
    let n = conn
        .query_row("SELECT count(*) FROM gone", [], |r| r.get(0))
        .unwrap();
    conn.execute("DELETE FROM gone", []).unwrap();
    n
}

/// Every row is written anew once the last whole write is a week old, also
/// for a feed that differs at each refresh and was never remembered by its
/// hash (a local file), and when another build wrote the guide.
#[test]
fn a_guide_is_written_whole_each_week() {
    let (_dir, mut conn) = db();
    add_feed(&conn, URL);
    let feed = |n: i64| {
        let mut p: Vec<String> = (0..50)
            .map(|i| NOW + 20 * DAY + i * 1800)
            .map(|t| prog("a", t, t + 1800, "Always"))
            .collect();
        p.push(prog(
            "b",
            NOW + 20 * DAY,
            NOW + 21 * DAY,
            &format!("New {n}"),
        ));
        doc(&p)
    };
    // Refreshes every 12 hours.
    let window = |n: i64| Window {
        max_start: i64::MAX,
        ..Window::around(NOW + n * DAY / 2)
    };
    import(&mut conn, URL, &feed(0), window(0));
    count_deletes(&conn);
    let mut whole = Vec::new();
    for n in 1..=30 {
        import(&mut conn, URL, &feed(n), window(n));
        match take_deletes(&conn) {
            0 => {}
            50 => whole.push(n),
            some => panic!("refresh {n} rewrote {some} of 50 programmes"),
        }
        assert_eq!(guide(&conn), fresh(&[(URL, &feed(n))], window(n)));
        check_index(&conn);
    }
    assert_eq!(whole, [14, 28]);

    conn.execute("UPDATE epg_bodies SET version = 'older'", [])
        .unwrap();
    import(&mut conn, URL, &feed(31), window(31));
    assert_eq!(take_deletes(&conn), 50, "another build");
    import(&mut conn, URL, &feed(32), window(30));
    assert_eq!(take_deletes(&conn), 50, "the clock went back");
}

/// Rows that do not add up after the swap, here because a trigger deletes
/// one more, are never committed: the refresh writes the feed whole.
#[tokio::test]
async fn rows_that_do_not_add_up_lead_to_a_whole_write() {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(64);
    let state = AppState::new(tmp.path().join("data"), Arc::new(sink), false)
        .await
        .unwrap();
    let path = tmp.path().join("g.xml");
    let url = path.to_string_lossy().into_owned();
    state.settings.write().epg_urls = vec![url.clone()];
    let now = chrono::Utc::now().timestamp();
    let list = |last: &str| {
        doc(&[
            prog("a", now, now + 60, "One"),
            prog("a", now + 60, now + 120, "Two"),
            prog("b", now, now + 60, last),
        ])
    };
    std::fs::write(&path, list("Three")).unwrap();
    epg::refresh_now(state.clone(), &url).await.unwrap();
    let (u, changed) = (url.clone(), list("Four"));
    std::fs::write(&path, &changed).unwrap();
    state
        .db_call(move |c| {
            c.execute_batch(
                "CREATE TRIGGER one_more AFTER DELETE ON epg_programs WHEN old.title = 'Three'
                 BEGIN DELETE FROM epg_programs WHERE title = 'One'; END;",
            )?;
            let before = rowids(c);
            let reader = std::io::Cursor::new(changed.into_bytes());
            // Not before the refresh above, which would read as the clock going back.
            let w = Window::around(chrono::Utc::now().timestamp());
            let err = ingest_reader(c, &u, reader, w, None, &mut |_, _| {}).unwrap_err();
            assert!(matches!(err, iptv_core::CoreError::Conflict(_)), "{err}");
            assert_eq!(rowids(c), before);
            Ok(())
        })
        .await
        .unwrap();
    let stats = epg::refresh_now(state.clone(), &url).await.unwrap();
    assert_eq!(stats.programs, 3);
    state
        .db_call(|c| {
            let titles: Vec<String> = guide(c).0.into_iter().map(|r| r.4).collect();
            assert_eq!(titles, ["One", "Two", "Four"]);
            check_index(c);
            Ok(())
        })
        .await
        .unwrap();
}

/// A feed that turns out to be new is not compared to its end; what was
/// compared before, repeats of it included, still ends up right.
#[test]
fn a_mostly_new_feed_stops_the_comparison() {
    let n = 6 * store::BATCH as i64;
    let run = |channel: &str, from: i64, count: i64, title: &str| -> Vec<String> {
        (0..count)
            .map(|i| NOW + (from + i) * 60)
            .map(|t| prog(channel, t, t + 60, title))
            .collect()
    };
    let first = run("a", 0, 100, "Kept");
    let last = run("b", 0, 3000, "Always");
    let old = doc(&[first.clone(), run("a", 100, n, "Old"), last.clone()].concat());
    // `some_kept`: the first programmes are as stored.
    for some_kept in [true, false] {
        let (_dir, mut conn) = db();
        add_feed(&conn, URL);
        let w = Window::around(NOW);
        import(&mut conn, URL, &old, w);
        count_deletes(&conn);
        let head = if some_kept { first.clone() } else { Vec::new() };
        let new = doc(&[
            head,
            run("a", 100, n, "New"),
            run("a", 0, 200, "Repeat"),
            last.clone(),
        ]
        .concat());
        let stats = import(&mut conn, URL, &new, w);
        assert_eq!(guide(&conn), fresh(&[(URL, &new)], w));
        assert_eq!(stats.programs, n as u64 + 3100);
        assert_eq!(take_deletes(&conn), 3000, "compared to the end");
        check_index(&conn);
        // The refresh after it compares again.
        import(&mut conn, URL, &new, w);
        assert_eq!(take_deletes(&conn), 0);
    }
}

/// A refresh that fails while it compares, or while it writes, or whose
/// download was cut off, leaves the stored guide, its counts and etag.
#[test]
fn a_failed_refresh_leaves_the_old_guide() {
    let (_dir, mut conn) = db();
    let w = Window::around(NOW);
    let xml = long_doc();
    import_as(&mut conn, URL, &xml, "h", w);
    let before = (guide(&conn), rowids(&conn));
    let changed = xml
        .replace("Show 3", "Refused 3")
        .replace("Show 5", "New 5");
    conn.execute_batch(
        "CREATE TRIGGER refuse BEFORE INSERT ON epg_programs WHEN new.title LIKE 'Refused%'
         BEGIN SELECT RAISE(ABORT, 'refused by the test'); END;",
    )
    .unwrap();
    let cut = &changed[..changed.len() * 2 / 3];
    for bad in [changed.as_str(), cut, "<tv></tv>", "not a guide", ""] {
        let reader = std::io::Cursor::new(bad.as_bytes().to_vec());
        ingest_reader(&mut conn, URL, reader, w, Some("x"), &mut |_, _| {}).unwrap_err();
        // Rows a failed swap leaves staged; the next refresh removes them too.
        store::discard_staging(&conn, URL).unwrap();
        assert_eq!((guide(&conn), rowids(&conn)), before);
        assert_eq!(store::source_row(&conn, URL).unwrap().unwrap().etag, None);
        assert!(store::same_body(&conn, URL, "h", w).unwrap());
        check_index(&conn);
    }
    conn.execute_batch("DROP TRIGGER refuse").unwrap();
    import(&mut conn, URL, &changed, w);
    assert_eq!(guide(&conn), fresh(&[(URL, &changed)], w));
    check_index(&conn);
}

/// The guide is cleared between the comparison and the swap: the swap is
/// refused rather than writing half a guide, and a whole refresh reads the
/// feed again.
#[tokio::test]
async fn a_clear_during_the_refresh_does_not_lose_programmes() {
    struct ClearOnce {
        db: std::sync::OnceLock<std::path::PathBuf>,
        armed: std::sync::atomic::AtomicBool,
    }
    impl iptv_core::EventSink for ClearOnce {
        fn emit(&self, e: AppEvent) {
            if e.kind == "epg.progress"
                && e.payload["phase"] == "saving"
                && self.armed.swap(false, std::sync::atomic::Ordering::SeqCst)
            {
                let mut c = Connection::open(self.db.get().unwrap()).unwrap();
                store::clear_all(&mut c).unwrap();
            }
        }
    }
    let tmp = tempfile::tempdir().unwrap();
    let sink = Arc::new(ClearOnce {
        db: Default::default(),
        armed: false.into(),
    });
    let state = AppState::new(tmp.path().join("data"), sink.clone(), false)
        .await
        .unwrap();
    sink.db.set(state.db_path()).unwrap();
    let path = tmp.path().join("g.xml");
    let url = path.to_string_lossy().into_owned();
    state.settings.write().epg_urls = vec![url.clone()];
    let now = chrono::Utc::now().timestamp();
    let list = |last: &str| {
        doc(&[
            prog("a", now, now + 60, "One"),
            prog("a", now + 60, now + 120, "Two"),
            prog("b", now, now + 60, last),
        ])
    };
    std::fs::write(&path, list("Three")).unwrap();
    epg::refresh_now(state.clone(), &url).await.unwrap();
    std::fs::write(&path, list("Four")).unwrap();
    sink.armed.store(true, std::sync::atomic::Ordering::SeqCst);
    let stats = epg::refresh_now(state.clone(), &url).await.unwrap();
    assert_eq!(stats.programs, 3);
    assert!(!sink.armed.load(std::sync::atomic::Ordering::SeqCst));
    state
        .db_call(|c| {
            assert_eq!(guide(c).0.len(), 3);
            check_index(c);
            Ok(())
        })
        .await
        .unwrap();
}

/// Two guides of 40 channels that differ in a tenth of their programmes.
fn kill_docs() -> [String; 2] {
    [0, 1].map(|v| {
        let mut list = Vec::new();
        for c in 0..40 {
            for i in 0..400i64 {
                let new = v == 1 && (i + c as i64) % 10 == 0;
                list.push(Listed {
                    channel: c,
                    start: NOW + i * 1800 + if new { 300 } else { 0 },
                    stop: Some(NOW + i * 1800 + 1500),
                    title: format!("Show {i}{}", if new { " new" } else { "" }),
                    desc: Some(format!("About show {i} of channel {c}")),
                    category: None,
                });
            }
        }
        write_feed(40, &list, v)
    })
}

/// Child process of the test below: refreshes one guide over the other until
/// it is killed.
#[test]
#[ignore = "run by a_process_killed_during_a_refresh_leaves_a_whole_guide"]
fn refresh_until_killed() {
    let Ok(path) = std::env::var("EPG_KILL_DB") else {
        return;
    };
    let mut conn = Connection::open(path).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL")
        .unwrap();
    let docs = kill_docs();
    println!("ready");
    for doc in docs.iter().cycle() {
        import(&mut conn, URL, doc, Window::around(NOW));
    }
}

#[test]
fn a_process_killed_during_a_refresh_leaves_a_whole_guide() {
    use std::io::BufRead;
    let (dir, mut conn) = db();
    let path = dir.path().join("t.db");
    add_feed(&conn, URL);
    let w = Window::around(NOW);
    let docs = kill_docs();
    import(&mut conn, URL, &docs[0], w);
    drop(conn);
    let whole = [0, 1].map(|i| fresh(&[(URL, &docs[i])], w));
    let mut killed_mid_refresh = 0;
    for round in 0..12u64 {
        let mut child = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "refresh_until_killed",
                "--ignored",
                "--nocapture",
            ])
            .env("EPG_KILL_DB", &path)
            .stdout(std::process::Stdio::piped())
            .spawn()
            .unwrap();
        let mut out = std::io::BufReader::new(child.stdout.take().unwrap());
        let mut line = String::new();
        while !line.contains("ready") {
            line.clear();
            assert!(out.read_line(&mut line).unwrap() > 0, "child ended");
        }
        std::thread::sleep(std::time::Duration::from_millis(20 + round * 37));
        child.kill().unwrap();
        child.wait().unwrap();

        // As the next start opens it.
        let mut conn = Connection::open(&path).unwrap();
        conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
        let check: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .unwrap();
        assert_eq!(check, "ok");
        let staging: i64 = conn
            .query_row(
                "SELECT count(*) FROM epg_sources WHERE origin = 'staging'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        killed_mid_refresh += staging;
        store::cleanup_on_boot(&conn).unwrap();
        let left = guide(&conn);
        assert!(whole.contains(&left), "round {round}: half a guide");
        search::ensure_index(&mut conn, true).unwrap();
        check_index(&conn);
    }
    assert!(killed_mid_refresh > 0, "no kill met a refresh");
    let mut conn = Connection::open(&path).unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON").unwrap();
    import(&mut conn, URL, &docs[1], w);
    assert_eq!(guide(&conn), whole[1]);
    check_index(&conn);
}
