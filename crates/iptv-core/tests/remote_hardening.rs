//! Remote control hardening and list freshness.
//!
//! - Every remote-control response carries `Cache-Control: no-store`,
//!   `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and
//!   `X-Frame-Options: DENY`: errors included, so no reply is cached, sniffed,
//!   framed or leaks the page URL.
//! - The remote page's CSP allows nothing by default, talks only to its own
//!   origin, cannot be framed, and loads no script or style from any host.
//! - The published channel list on the phone follows the app: hiding a live
//!   group, renaming a channel, parental changes, a new catalog and removing
//!   the source each fill it again, so the phone never offers a channel the
//!   app hides or no longer has.

use axum::extract::connect_info::MockConnectInfo;
use iptv_core::events::BroadcastSink;
use iptv_core::remote;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::AppState;
use serde_json::{json, Value};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

struct Fixture {
    _tmp: tempfile::TempDir,
    state: Arc<AppState>,
    base: String,
    port: u16,
    http: reqwest::Client,
}

async fn fixture() -> Fixture {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(64);
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(sink), false)
        .await
        .unwrap();
    let info = remote::start_on(state.clone(), 0).await.unwrap();
    Fixture {
        _tmp: tmp,
        state,
        base: format!("{}/api/remote-control", info.url),
        port: info.port,
        http: reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap(),
    }
}

/// Sends a raw HTTP/1.1 request (so the Host header is exactly what we
/// write) and returns the status and the lowercased header block.
async fn raw(port: u16, request: &str) -> (u16, String) {
    let mut s = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    s.write_all(request.as_bytes()).await.unwrap();
    let mut buf = Vec::new();
    tokio::time::timeout(Duration::from_secs(5), s.read_to_end(&mut buf))
        .await
        .unwrap()
        .unwrap();
    let text = String::from_utf8_lossy(&buf).replace("\r\n", "\n");
    let head = text.split("\n\n").next().unwrap_or_default().to_owned();
    let status = head
        .lines()
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|c| c.parse().ok())
        .unwrap_or_else(|| panic!("bad response: {text}"));
    (status, head.to_ascii_lowercase())
}

const HARDENING: [(&str, &str); 4] = [
    ("cache-control", "no-store"),
    ("x-content-type-options", "nosniff"),
    ("referrer-policy", "no-referrer"),
    ("x-frame-options", "DENY"),
];

fn assert_hardened(what: &str, r: &reqwest::Response) {
    for (name, want) in HARDENING {
        assert_eq!(
            r.headers().get(name).and_then(|v| v.to_str().ok()),
            Some(want),
            "{what}: {name}"
        );
    }
}

/// No remote-control reply may be cached, sniffed, framed or send a Referer,
/// errors included.
#[tokio::test]
async fn every_remote_control_response_carries_the_hardening_headers() {
    let f = fixture().await;
    let page = format!("http://127.0.0.1:{}", f.port);

    let r = f.http.get(format!("{page}/")).send().await.unwrap();
    assert_eq!(r.status(), 200);
    assert_hardened("page", &r);

    let r = f
        .http
        .get(format!("{}/status", f.base))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_hardened("status", &r);

    let r = f
        .http
        .get(format!("{}/channels", f.base))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_hardened("channels", &r);

    let r = f
        .http
        .post(format!("{}/channel/up", f.base))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 200);
    assert_hardened("channel/up", &r);

    let r = f
        .http
        .post(format!("{}/channel/up", f.base))
        .header("Origin", "http://evil.example")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 403);
    assert_hardened("foreign origin", &r);

    let r = f.http.get(format!("{page}/nope")).send().await.unwrap();
    assert_eq!(r.status(), 404);
    assert_hardened("missing page", &r);

    let r = f
        .http
        .post(format!("{}/nope", f.base))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 404);
    assert_hardened("missing endpoint", &r);

    let r = f
        .http
        .post(format!("{}/channel/select", f.base))
        .json(&json!({ "number": 0 }))
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 400);
    assert_hardened("bad input", &r);

    let r = f
        .http
        .post(format!("{}/volume", f.base))
        .body("{not json")
        .send()
        .await
        .unwrap();
    assert_eq!(r.status(), 400);
    assert_hardened("bad json", &r);

    // A rebinding Host is refused with the same headers.
    let (status, head) = raw(
        f.port,
        "GET /api/remote-control/status HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n",
    )
    .await;
    assert_eq!(status, 403);
    assert_raw_hardened("rebinding host", &head);

    remote::stop(f.state.clone()).await.unwrap();
}

const LAN_IP: Ipv4Addr = Ipv4Addr::new(192, 168, 1, 5);

/// Serves the LAN-aware router on loopback; every request appears to come
/// from a phone on the LAN (`MockConnectInfo`). Returns the port.
async fn serve_lan(state: &Arc<AppState>) -> u16 {
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    let phone: SocketAddr = "192.168.1.20:51000".parse().unwrap();
    let app =
        remote::router_with_lan(state.clone(), port, vec![LAN_IP]).layer(MockConnectInfo(phone));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    port
}

fn assert_raw_hardened(what: &str, head: &str) {
    for (name, want) in HARDENING {
        let line = format!("{name}: {}", want.to_ascii_lowercase());
        assert!(
            head.lines().any(|l| l.trim() == line),
            "{what}: {name}\n{head}"
        );
    }
}

/// The guard answers a LAN phone without a session (401) and a device list
/// it cannot read (503) itself, before the route runs: those replies carry
/// the same headers.
#[tokio::test]
async fn lan_refusals_carry_the_hardening_headers() {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(64);
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(sink), true)
        .await
        .unwrap();
    let port = serve_lan(&state).await;
    let status = |extra: &str| {
        format!(
            "GET /api/remote-control/status HTTP/1.1\r\nHost: {LAN_IP}:{port}\r\n{extra}Connection: close\r\n\r\n"
        )
    };
    let hide = |sql: &str| state.conn().unwrap().execute(sql, []).unwrap();

    // The paired-device list cannot be read: 503.
    hide("ALTER TABLE app_state RENAME TO app_state_hidden");
    let (code, head) = raw(port, &status("")).await;
    assert_eq!(code, 503, "{head}");
    assert_raw_hardened("LAN 503", &head);
    hide("ALTER TABLE app_state_hidden RENAME TO app_state");

    // No session, then a stale one (its cookie is cleared): 401.
    let (code, head) = raw(port, &status("")).await;
    assert_eq!(code, 401, "{head}");
    assert_raw_hardened("LAN 401", &head);
    let cookie = format!("Cookie: {}=stale\r\n", remote::pairing::SESSION_COOKIE);
    let (code, head) = raw(port, &status(&cookie)).await;
    assert_eq!(code, 401, "{head}");
    assert!(head.contains("set-cookie:"), "{head}");
    assert_raw_hardened("LAN 401 with a stale cookie", &head);

    // The pairing page a LAN phone may load without a session.
    let (code, head) = raw(
        port,
        &format!("GET / HTTP/1.1\r\nHost: {LAN_IP}:{port}\r\nConnection: close\r\n\r\n"),
    )
    .await;
    assert_eq!(code, 200, "{head}");
    assert_raw_hardened("LAN page", &head);
}

// ---------------------------------------------------------------------------
// Page CSP
// ---------------------------------------------------------------------------

/// Directive name -> source list, in order.
fn csp_directives(csp: &str) -> Vec<(String, Vec<String>)> {
    csp.split(';')
        .map(str::trim)
        .filter(|d| !d.is_empty())
        .map(|d| {
            let mut parts = d.split_ascii_whitespace();
            let name = parts.next().unwrap_or_default().to_ascii_lowercase();
            (name, parts.map(str::to_owned).collect())
        })
        .collect()
}

/// Ways the remote page's CSP is looser than it must be.
fn remote_csp_problems(csp: &str) -> Vec<String> {
    let directives = csp_directives(csp);
    let get = |name: &str| {
        directives
            .iter()
            .find(|(n, _)| n == name)
            .map(|(_, v)| v.clone())
    };
    let mut problems = Vec::new();
    for (name, want) in [
        ("default-src", "'none'"),
        ("connect-src", "'self'"),
        ("frame-ancestors", "'none'"),
    ] {
        match get(name) {
            Some(v) if v == [want] => {}
            other => problems.push(format!("{name} is {other:?}, want [{want}]")),
        }
    }
    // Inline code (with an optional nonce or hash) only: no host, scheme or
    // wildcard source a CDN or an attacker could serve script from.
    let keyword_only = |s: &str| {
        matches!(s, "'self'" | "'none'" | "'unsafe-inline'")
            || s.starts_with("'nonce-")
            || s.starts_with("'sha256-")
            || s.starts_with("'sha384-")
            || s.starts_with("'sha512-")
    };
    // CSP3's script-src-elem / -attr and style-src-elem / -attr override
    // script-src and style-src, so every one of them is held to this.
    for (name, sources) in &directives {
        if !(name.starts_with("script-src") || name.starts_with("style-src")) {
            continue;
        }
        for s in sources {
            if !keyword_only(s) {
                problems.push(format!("{name} allows {s}"));
            }
        }
    }
    problems
}

#[test]
fn remote_csp_check_flags_host_sources_and_loose_defaults() {
    let strict = "default-src 'none'; script-src 'unsafe-inline' 'nonce-abc'; style-src 'self' 'sha256-xyz='; connect-src 'self'; frame-ancestors 'none'";
    assert_eq!(remote_csp_problems(strict), Vec::<String>::new());

    let cdn = strict.replace("'nonce-abc'", "https://cdn.example");
    assert!(remote_csp_problems(&cdn)
        .iter()
        .any(|p| p.contains("https://cdn.example")));
    // The CSP3 sub-directives override script-src / style-src.
    for sub in [
        "script-src-elem",
        "script-src-attr",
        "style-src-elem",
        "style-src-attr",
    ] {
        let hosted = format!("{strict}; {sub} 'unsafe-inline' https://cdn.example");
        let p = remote_csp_problems(&hosted);
        assert!(
            p.iter()
                .any(|m| m.contains(sub) && m.contains("https://cdn.example")),
            "{sub}: {p:?}"
        );
        let inline = format!("{strict}; {sub} 'unsafe-inline'");
        assert_eq!(remote_csp_problems(&inline), Vec::<String>::new(), "{sub}");
    }
    let wildcard = strict.replace("style-src 'self'", "style-src *");
    assert!(!remote_csp_problems(&wildcard).is_empty());
    let open = strict.replace("default-src 'none'", "default-src 'self'");
    assert!(!remote_csp_problems(&open).is_empty());
    let framable = strict.replace("; frame-ancestors 'none'", "");
    assert!(!remote_csp_problems(&framable).is_empty());
    let any_connect = strict.replace("connect-src 'self'", "connect-src 'self' https:");
    assert!(!remote_csp_problems(&any_connect).is_empty());
}

/// The remote page is a tiny inline app: it needs no network source but its
/// own API, and no page may frame it (clickjacking a TV remote).
#[tokio::test]
async fn remote_page_csp_denies_by_default_and_loads_no_hosted_code() {
    let f = fixture().await;
    for path in ["/", "/index.html"] {
        let r = f
            .http
            .get(format!("http://127.0.0.1:{}{path}", f.port))
            .send()
            .await
            .unwrap();
        assert_eq!(r.status(), 200, "{path}");
        let csp = r
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_else(|| panic!("{path}: no CSP"))
            .to_owned();
        let problems = remote_csp_problems(&csp);
        assert!(problems.is_empty(), "{path}: {csp}\n{problems:#?}");
    }
    remote::stop(f.state.clone()).await.unwrap();
}

// ---------------------------------------------------------------------------
// The published list follows the app
// ---------------------------------------------------------------------------

async fn channels(http: &reqwest::Client, base: &str) -> Vec<(String, String)> {
    let all: Value = http
        .get(format!("{base}/channels"))
        .send()
        .await
        .unwrap()
        .json()
        .await
        .unwrap();
    all["channels"]
        .as_array()
        .unwrap()
        .iter()
        .map(|c| {
            (
                c["id"].as_str().unwrap().to_owned(),
                c["name"].as_str().unwrap().to_owned(),
            )
        })
        .collect()
}

/// Waits up to 5 s for the remote's channel names to read `want`.
async fn wait_for_names(http: &reqwest::Client, base: &str, want: &[&str], after: &str) {
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let names: Vec<String> = channels(http, base)
            .await
            .into_iter()
            .map(|(_, n)| n)
            .collect();
        if names == want {
            return;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "after {after}: list is {names:?}, want {want:?}"
        );
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

async fn call(router: &RpcRouter, state: &Arc<AppState>, cmd: &str, args: Value) -> Value {
    router
        .dispatch(state.clone(), cmd, args)
        .await
        .unwrap_or_else(|e| panic!("{cmd} failed: {} {:?}", e.message, e.code))
}

fn playlist(extra: &str) -> String {
    format!(
        "#EXTM3U\n\
         #EXTINF:-1 group-title=\"News\",Alpha\nhttp://s.example/a.ts\n\
         #EXTINF:-1 group-title=\"Sport\",Beta\nhttp://s.example/b.ts\n\
         #EXTINF:-1 group-title=\"Kids\",Gamma\nhttp://s.example/c.ts\n{extra}"
    )
}

/// The phone must never offer a channel the app hides or no longer has:
/// every change that alters the app's live list fills the published one again.
#[tokio::test]
async fn remote_channel_list_is_refilled_after_every_change_that_alters_it() {
    use iptv_core::model::{M3uOrigin, SourceKind};
    use iptv_core::sources::{AddSourceArgs, M3uAddInput};

    let f = fixture().await;
    iptv_core::m3u::init(f.state.clone()).await.unwrap();
    let src = iptv_core::sources::add(
        f.state.clone(),
        AddSourceArgs {
            kind: SourceKind::M3u,
            name: "Pasted".into(),
            auto_refresh: None,
            m3u: Some(M3uAddInput {
                origin: Some(M3uOrigin::Text),
                text: Some(playlist("")),
                ..Default::default()
            }),
            xtream: None,
            stalker: None,
        },
    )
    .await
    .map_err(|e| e.error)
    .unwrap();
    let router = build_router();
    let (r, s, base, http) = (&router, &f.state, f.base.as_str(), &f.http);
    let sid = src.id.clone();

    call(r, s, "remote.publishSource", json!({ "sourceId": sid })).await;
    wait_for_names(http, base, &["Alpha", "Beta", "Gamma"], "publish").await;

    // A hidden live group.
    let sport = iptv_core::m3u::group_id("Sport");
    call(
        r,
        s,
        "catalog.setCategoryHidden",
        json!({ "sourceId": sid, "contentType": "live", "categoryId": sport, "hidden": true }),
    )
    .await;
    wait_for_names(http, base, &["Alpha", "Gamma"], "catalog.setCategoryHidden").await;

    // A channel edit.
    let (alpha_id, _) = channels(http, base)
        .await
        .into_iter()
        .find(|(_, n)| n == "Alpha")
        .unwrap();
    let item_id = alpha_id.split_once('|').unwrap().1.to_owned();
    call(
        r,
        s,
        "channels.rename",
        json!({ "ref": { "sourceId": sid, "contentType": "live", "itemId": item_id }, "name": "Alpha Prime" }),
    )
    .await;
    wait_for_names(http, base, &["Alpha Prime", "Gamma"], "channels.rename").await;

    // A new catalog (sources.changed, reason catalog).
    let delta = "#EXTINF:-1 group-title=\"News\",Delta\nhttp://s.example/d.ts\n";
    call(
        r,
        s,
        "sources.update",
        json!({ "id": sid, "patch": { "text": playlist(delta) } }),
    )
    .await;
    call(r, s, "sources.refresh", json!({ "id": sid })).await;
    wait_for_names(
        http,
        base,
        &["Alpha Prime", "Gamma", "Delta"],
        "a new catalog",
    )
    .await;

    // Parental controls: a locked group in hide mode, then an unlock.
    call(r, s, "parental.setPin", json!({ "newPin": "2468" })).await;
    let kids = iptv_core::m3u::group_id("Kids");
    call(
        r,
        s,
        "parental.setLocked",
        json!({
            "target": { "sourceId": sid, "contentType": "live", "kind": "category", "targetId": kids, "name": "Kids" },
            "locked": true
        }),
    )
    .await;
    wait_for_names(http, base, &["Alpha Prime", "Delta"], "a parental lock").await;
    call(r, s, "parental.unlock", json!({ "pin": "2468" })).await;
    wait_for_names(
        http,
        base,
        &["Alpha Prime", "Gamma", "Delta"],
        "a parental unlock",
    )
    .await;

    // Removing the source (sources.changed, reason removed).
    call(r, s, "sources.remove", json!({ "id": sid })).await;
    wait_for_names(http, base, &[], "sources.remove").await;

    remote::stop(f.state.clone()).await.unwrap();
}
