//! Remote control hardening and list freshness.
//!
//! - Every remote-control response, errors included, carries
//!   `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`,
//!   `Referrer-Policy: no-referrer` and `X-Frame-Options: DENY`, so no reply
//!   is cached, sniffed, framed or leaks the page URL.
//! - The remote page's CSP allows nothing by default, talks only to its own
//!   origin, cannot be framed, and loads no script or style from any host.
//! - Hiding a live group, renaming a channel, parental changes, a new catalog
//!   and removing the source each refill the published channel list, so the
//!   phone never offers a channel the app hides or no longer has.

use axum::extract::connect_info::MockConnectInfo;
use iptv_core::events::BroadcastSink;
use iptv_core::remote;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::AppState;
use reqwest::header::{HeaderMap, COOKIE, HOST, ORIGIN};
use serde_json::{json, Value};
use std::net::{Ipv4Addr, SocketAddr};
use std::sync::Arc;
use std::time::Duration;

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

fn assert_hardened(what: &str, h: &HeaderMap) {
    for (name, want) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("referrer-policy", "no-referrer"),
        ("x-frame-options", "DENY"),
    ] {
        let got = h.get(name).and_then(|v| v.to_str().ok());
        assert_eq!(got, Some(want), "{what}: {name}");
    }
}

#[tokio::test]
async fn every_remote_control_response_carries_the_hardening_headers() {
    let f = fixture().await;
    let (http, api) = (&f.http, &f.base);
    let page = format!("http://127.0.0.1:{}/", f.port);
    let cases = [
        ("page", http.get(page), 200),
        ("status", http.get(format!("{api}/status")), 200),
        (
            "foreign origin",
            http.post(format!("{api}/channel/up"))
                .header(ORIGIN, "http://evil.example"),
            403,
        ),
        ("missing endpoint", http.post(format!("{api}/nope")), 404),
        (
            "bad input",
            http.post(format!("{api}/channel/select"))
                .json(&json!({ "number": 0 })),
            400,
        ),
        (
            "bad json",
            http.post(format!("{api}/volume")).body("{not json"),
            400,
        ),
    ];
    for (what, req, status) in cases {
        let r = req.send().await.unwrap();
        assert_eq!(r.status(), status, "{what}");
        assert_hardened(what, r.headers());
    }
    remote::stop(f.state.clone()).await.unwrap();
}

/// The guard itself answers a LAN phone without a session (401) and a device
/// list it cannot read (503), before any route runs.
#[tokio::test]
async fn lan_refusals_carry_the_hardening_headers() {
    let tmp = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(64);
    let state = AppState::new(tmp.path().to_path_buf(), Arc::new(sink), true)
        .await
        .unwrap();
    // The LAN-aware router on loopback; every request comes from a LAN phone.
    let listener = tokio::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0))
        .await
        .unwrap();
    let port = listener.local_addr().unwrap().port();
    let lan_ip = Ipv4Addr::new(192, 168, 1, 5);
    let phone: SocketAddr = "192.168.1.20:51000".parse().unwrap();
    let app =
        remote::router_with_lan(state.clone(), port, vec![lan_ip]).layer(MockConnectInfo(phone));
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    let http = reqwest::Client::new();
    let status = || {
        http.get(format!("http://127.0.0.1:{port}/api/remote-control/status"))
            .header(HOST, format!("{lan_ip}:{port}"))
            .header(COOKIE, format!("{}=stale", remote::pairing::SESSION_COOKIE))
    };
    let hide = |sql: &str| state.conn().unwrap().execute(sql, []).unwrap();

    hide("ALTER TABLE app_state RENAME TO app_state_hidden");
    let r = status().send().await.unwrap();
    assert_eq!(r.status(), 503);
    assert_hardened("LAN 503", r.headers());
    hide("ALTER TABLE app_state_hidden RENAME TO app_state");

    let r = status().send().await.unwrap();
    assert_eq!(r.status(), 401);
    assert_hardened("LAN 401", r.headers());
}

/// Ways a remote page CSP is looser than allowed.
fn remote_csp_problems(csp: &str) -> Vec<String> {
    let directives: Vec<(String, Vec<&str>)> = csp
        .split(';')
        .filter_map(|d| {
            let mut parts = d.split_ascii_whitespace();
            Some((parts.next()?.to_ascii_lowercase(), parts.collect()))
        })
        .collect();
    let mut problems = Vec::new();
    for (name, want) in [
        ("default-src", "'none'"),
        ("connect-src", "'self'"),
        ("frame-ancestors", "'none'"),
    ] {
        match directives.iter().find(|(n, _)| n == name) {
            Some((_, v)) if v == &[want] => {}
            other => problems.push(format!("{name} is {:?}, want {want}", other.map(|d| &d.1))),
        }
    }
    // script-src, style-src and their CSP3 -elem / -attr overrides: inline code
    // (optionally nonce- or hash-pinned) or 'self', never a host or scheme.
    let scripts = directives
        .iter()
        .filter(|(n, _)| n.starts_with("script-src") || n.starts_with("style-src"));
    for (name, sources) in scripts {
        for s in sources {
            let keyword = matches!(*s, "'self'" | "'none'" | "'unsafe-inline'")
                || ["'nonce-", "'sha256-", "'sha384-", "'sha512-"]
                    .iter()
                    .any(|p| s.starts_with(p));
            if !keyword {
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
    for loose in [
        strict.replace("'nonce-abc'", "https://cdn.example"),
        format!("{strict}; script-src-elem 'unsafe-inline' https://cdn.example"),
        strict.replace("style-src 'self'", "style-src *"),
        strict.replace("default-src 'none'", "default-src 'self'"),
        strict.replace("connect-src 'self'", "connect-src 'self' https:"),
        strict.replace("; frame-ancestors 'none'", ""),
    ] {
        assert!(!remote_csp_problems(&loose).is_empty(), "{loose}");
    }
}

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
        let csp = r.headers()["content-security-policy"].to_str().unwrap();
        let problems = remote_csp_problems(csp);
        assert!(problems.is_empty(), "{path}: {csp}\n{problems:#?}");
    }
    remote::stop(f.state.clone()).await.unwrap();
}

/// The published channels as (id, name).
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
                c["id"].as_str().unwrap().into(),
                c["name"].as_str().unwrap().into(),
            )
        })
        .collect()
}

/// Waits up to 5 s for the published channel names to read `want`.
async fn wait_for_names(http: &reqwest::Client, base: &str, want: &[&str], after: &str) {
    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    loop {
        let names: Vec<String> = channels(http, base)
            .await
            .into_iter()
            .map(|c| c.1)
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

async fn call(router: &RpcRouter, state: &Arc<AppState>, cmd: &str, args: Value) {
    if let Err(e) = router.dispatch(state.clone(), cmd, args).await {
        panic!("{cmd} failed: {} {:?}", e.message, e.code);
    }
}

fn playlist(extra: &str) -> String {
    format!(
        "#EXTM3U\n\
         #EXTINF:-1 group-title=\"News\",Alpha\nhttp://s.example/a.ts\n\
         #EXTINF:-1 group-title=\"Sport\",Beta\nhttp://s.example/b.ts\n\
         #EXTINF:-1 group-title=\"Kids\",Gamma\nhttp://s.example/c.ts\n{extra}"
    )
}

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

    let sport = iptv_core::m3u::group_id("Sport");
    call(
        r,
        s,
        "catalog.setCategoryHidden",
        json!({ "sourceId": sid, "contentType": "live", "categoryId": sport, "hidden": true }),
    )
    .await;
    wait_for_names(http, base, &["Alpha", "Gamma"], "catalog.setCategoryHidden").await;

    let (alpha_id, _) = channels(http, base)
        .await
        .into_iter()
        .find(|(_, n)| n == "Alpha")
        .unwrap();
    let item_id = alpha_id.split_once('|').unwrap().1;
    call(
        r,
        s,
        "channels.rename",
        json!({ "ref": { "sourceId": sid, "contentType": "live", "itemId": item_id }, "name": "Alpha Prime" }),
    )
    .await;
    wait_for_names(http, base, &["Alpha Prime", "Gamma"], "channels.rename").await;

    // A new catalog: sources.changed with reason catalog.
    let delta = "#EXTINF:-1 group-title=\"News\",Delta\nhttp://s.example/d.ts\n";
    call(
        r,
        s,
        "sources.update",
        json!({ "id": sid, "patch": { "text": playlist(delta) } }),
    )
    .await;
    call(r, s, "sources.refresh", json!({ "id": sid })).await;
    let all = ["Alpha Prime", "Gamma", "Delta"];
    wait_for_names(http, base, &all, "a new catalog").await;

    // A locked group in parental hide mode, then an unlock.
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
    wait_for_names(http, base, &all, "a parental unlock").await;

    // sources.changed with reason removed.
    call(r, s, "sources.remove", json!({ "id": sid })).await;
    wait_for_names(http, base, &[], "sources.remove").await;

    remote::stop(f.state.clone()).await.unwrap();
}
