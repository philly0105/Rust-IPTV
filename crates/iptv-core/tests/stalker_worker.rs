//! Big Stalker answers (the channel list, the bulk guide) are parsed and
//! freed on a thread of their own. On a runtime worker they stopped every request
//! and stream it serves, for 0.6 s with 20,000 channels on one core.
//!
//! Not a timing test: a counting allocator tells which thread builds and
//! frees the answer trees. The tests run on a current-thread runtime, whose
//! only worker is the test's own thread; the portal has a thread of its own.

use axum::extract::{Query, State};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use iptv_core::error::CoreError;
use iptv_core::events::NoopSink;
use iptv_core::model::StalkerSourceConfig;
use iptv_core::rpc::RpcRouter;
use iptv_core::stalker::session::{Req, StalkerClient};
use iptv_core::stalker::Runtime;
use iptv_core::AppState;
use serde_json::{json, Value};
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;
use std::collections::HashMap;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};

const SID: &str = "stk1";
const CHANNELS: usize = 4_000;

thread_local! {
    static ALLOCS: Cell<usize> = const { Cell::new(0) };
    static FREES: Cell<usize> = const { Cell::new(0) };
}

struct Counting;

// SAFETY: every call goes to `System` unchanged.
unsafe impl GlobalAlloc for Counting {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        let _ = ALLOCS.try_with(|n| n.set(n.get() + 1));
        System.alloc(layout)
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        let _ = FREES.try_with(|n| n.set(n.get() + 1));
        System.dealloc(ptr, layout)
    }
}

#[global_allocator]
static COUNTING: Counting = Counting;

/// `(allocations, frees)` of this thread since the last call.
fn on_worker() -> (usize, usize) {
    (ALLOCS.replace(0), FREES.replace(0))
}

/// Bodies served per `type.action`, and how often each was asked for.
#[derive(Default)]
struct Portal {
    bodies: Mutex<HashMap<String, Vec<u8>>>,
    asked: AtomicUsize,
}

impl Portal {
    fn serve(&self, key: &str, body: impl Into<Vec<u8>>) {
        self.bodies.lock().unwrap().insert(key.into(), body.into());
        self.asked.store(0, Ordering::SeqCst);
    }
}

async fn portal_php(
    State(p): State<Arc<Portal>>,
    Query(q): Query<HashMap<String, String>>,
) -> Response {
    let key = format!("{}.{}", q["type"], q["action"]);
    p.asked.fetch_add(1, Ordering::SeqCst);
    let body = p.bodies.lock().unwrap().get(&key).cloned();
    body.unwrap_or_else(|| br#"{"js":[]}"#.to_vec())
        .into_response()
}

struct Env {
    state: Arc<AppState>,
    router: RpcRouter,
    client: StalkerClient,
    portal: Arc<Portal>,
    _tmp: tempfile::TempDir,
}

impl Env {
    async fn ok(&self, cmd: &str, args: Value) -> Value {
        match self.router.dispatch(self.state.clone(), cmd, args).await {
            Ok(v) => v,
            Err(e) => panic!("{cmd} failed: {:?} {}", e.code, e.message),
        }
    }
}

/// A source on a fresh portal, with its session cached (no handshake).
async fn env() -> Env {
    let portal = Arc::new(Portal::default());
    let listener = std::net::TcpListener::bind(("127.0.0.1", 0)).unwrap();
    listener.set_nonblocking(true).unwrap();
    let port = listener.local_addr().unwrap().port();
    let served = portal.clone();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async move {
            let app = Router::new()
                .route("/portal.php", get(portal_php))
                .with_state(served);
            let listener = tokio::net::TcpListener::from_std(listener).unwrap();
            axum::serve(listener, app).await.unwrap();
        });
    });

    let tmp = tempfile::tempdir().unwrap();
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    iptv_core::stalker::init(state.clone()).await.unwrap();
    let cfg: StalkerSourceConfig = serde_json::from_value(json!({
        "portalUrl": format!("http://127.0.0.1:{port}/c/"),
        "macAddress": "00:1A:79:00:00:01",
        "isFullPortal": true,
    }))
    .unwrap();
    let session = json!({
        "endpoint": format!("http://127.0.0.1:{port}/portal.php"),
        "token": "cached-token",
        "random": "0".repeat(40),
        "identity": iptv_core::stalker::session::identity_fingerprint(&cfg),
    })
    .to_string();
    let config_json = serde_json::to_string(&cfg).unwrap();
    state
        .db_call(move |c| {
            c.execute(
                "INSERT INTO sources (id, kind, name, config_json) VALUES (?1, 'stalker', 'Big portal', ?2)",
                rusqlite::params![SID, config_json],
            )?;
            c.execute(
                "INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP)",
                rusqlite::params![iptv_core::stalker::session::token_key(SID), session],
            )?;
            Ok(())
        })
        .await
        .unwrap();
    let client = StalkerClient::with_config(&state, SID, cfg).await.unwrap();
    let mut router = RpcRouter::new();
    iptv_core::stalker::rpc::register(&mut router);
    Env {
        state,
        router,
        client,
        portal,
        _tmp: tmp,
    }
}

fn channels() -> Vec<u8> {
    let rows: Vec<Value> = (0..CHANNELS)
        .map(|i| {
            json!({"id": i.to_string(), "name": format!("Channel {i}"), "number": i.to_string(),
                   "cmd": format!("ffrt http://x/{i}"), "logo": format!("http://x/{i}.png"),
                   "xmltv_id": format!("ch{i}.x")})
        })
        .collect();
    json!({"js": {"data": rows}}).to_string().into_bytes()
}

fn guide() -> Vec<u8> {
    let start = chrono::Utc::now().timestamp();
    let rows: serde_json::Map<String, Value> = (0..CHANNELS)
        .map(|i| {
            let show = json!({"id": i.to_string(), "name": format!("Show {i}"), "descr": "About things",
                              "start_timestamp": start, "stop_timestamp": start + 1800});
            (i.to_string(), json!([show]))
        })
        .collect();
    json!({"js": {"data": rows}}).to_string().into_bytes()
}

/// Every channel's tree takes a dozen allocations or more, so one per
/// channel means the worker touched none of them.
#[tokio::test]
async fn the_worker_neither_builds_nor_frees_a_big_answer() {
    let e = env().await;
    e.portal.serve("itv.get_all_channels", channels());
    e.portal.serve("itv.get_epg_info", guide());
    let sync = json!({"sourceId": SID});
    let first = e.ok("stalker.sync", sync.clone()).await;
    assert_eq!(first["channels"], CHANNELS);

    on_worker();
    let again = e.ok("stalker.sync", sync).await;
    let (built, freed) = on_worker();
    assert_eq!(again["unchanged"], true, "{again}");
    assert!(built < CHANNELS, "unchanged refresh: {built} allocations");
    assert!(freed < CHANNELS, "unchanged refresh: {freed} frees");

    let channel = json!({"sourceId": SID, "contentType": "live", "itemId": "7"});
    let shows = e.ok("stalker.epg", json!({ "ref": channel })).await;
    let (built, freed) = on_worker();
    assert_eq!(shows[0]["title"], "Show 7", "{shows}");
    assert!(built < CHANNELS, "bulk guide: {built} allocations");
    assert!(freed < CHANNELS, "bulk guide: {freed} frees");

    Runtime::get(&e.state).forget_source(SID);
    let (_, freed) = on_worker();
    assert!(freed < CHANNELS, "old bulk guide: {freed} frees");
}

/// An answer gives the same result and the same words at any size, and is
/// not asked for more often. (The 256 MB cap has its test in `session.rs`.)
#[tokio::test]
async fn a_big_answer_fails_like_a_small_one() {
    let e = env().await;
    let ask = || async {
        e.client
            .call(Req::new("itv", "get_all_channels"))
            .await
            .map_err(|err| match err {
                CoreError::Network(m) => ("network", m),
                CoreError::Invalid(m) => ("invalid", m),
                CoreError::Auth(m) => ("auth", m),
                other => panic!("{other:?}"),
            })
    };
    let invalid = |m: &str| Err(("invalid", format!("Stalker itv/get_all_channels: {m}")));
    let not_stalker = invalid("the portal answer is not a Stalker response");
    let html = invalid("the portal answered with an HTML page instead of data");
    let empty = Err((
        "network",
        "Stalker itv/get_all_channels: the portal sent an empty response".to_string(),
    ));
    // `{pad}` grows a body past the size that is parsed on that thread.
    type Answer = Result<Value, (&'static str, String)>;
    let cases: [(&[u8], Answer, usize); 7] = [
        (b"{pad}", empty, 3),
        (b"<html>{pad}</html>", html, 1),
        (b"{\"js\":[1,2{pad}", not_stalker.clone(), 1),
        (b"{\"js\":[1,2]{pad}}}", not_stalker.clone(), 1),
        (b"{\"other\":[1,2]{pad}}", not_stalker, 1),
        (b"\xef\xbb\xbf{\"js\":[1,2]{pad}}", Ok(json!([1, 2])), 1),
        (b"{\"js\":[\"\xff\"]{pad}}", Ok(json!(["\u{fffd}"])), 1),
    ];
    for (body, expected, asked) in cases {
        let at = body.windows(5).position(|w| w == b"{pad}").unwrap();
        for pad in [0, 2 * 1024 * 1024] {
            let padded = [&body[..at], &vec![b' '; pad], &body[at + 5..]].concat();
            e.portal.serve("itv.get_all_channels", padded);
            let shown = String::from_utf8_lossy(body);
            assert_eq!(ask().await, expected, "{shown} + {pad}");
            let times = e.portal.asked.load(Ordering::SeqCst);
            assert_eq!(times, asked, "{shown} + {pad}");
        }
    }
}
