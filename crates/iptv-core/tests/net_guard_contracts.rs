//! Server-mode network guard rules. The server fetches URLs that users and
//! playlists hand it, so it must never become a way into the machine's own
//! network:
//!
//! - In server mode `http::pinned_client` gives no client, so no connection
//!   skips the guarded resolver by naming its address up front.
//! - The guarded resolver drops non-public addresses of a name it does not
//!   trust when the connection is made, so a name checked earlier cannot
//!   rebind to a private address.
//! - `--allow-private-targets` lifts only the address check: other schemes
//!   and URLs with user-info credentials are still refused.
//!
//! Offline: `localhost` and IP-literal names (which resolve without DNS)
//! stand in for names that resolve to private addresses.

use iptv_core::events::NoopSink;
use iptv_core::http::{self, check_target, Authority, NetGuard, ServerMode, TargetError};
use iptv_core::AppState;
use reqwest::dns::{Name, Resolve};
use std::net::SocketAddr;
use std::path::Path;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;
use url::Url;

async fn new_state(dir: &Path, desktop: bool) -> Arc<AppState> {
    AppState::new(dir.to_path_buf(), Arc::new(NoopSink), desktop)
        .await
        .unwrap()
}

/// What a lookup of `host` through `resolver` gives: its addresses, or the
/// refusal the guard put in the error chain (`Err(None)`: another error).
async fn lookup(
    resolver: &dyn Resolve,
    host: &str,
) -> Result<Vec<SocketAddr>, Option<http::BlockedTarget>> {
    let name: Name = host.parse().expect("a valid host name");
    match resolver.resolve(name).await {
        Ok(addrs) => Ok(addrs.collect()),
        Err(err) => Err(http::find_blocked(err.as_ref())),
    }
}

/// A loopback listener that counts the connections it accepts.
async fn counting_listener() -> (u16, Arc<AtomicUsize>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let accepted = Arc::new(AtomicUsize::new(0));
    let seen = accepted.clone();
    tokio::spawn(async move {
        while let Ok((sock, _)) = listener.accept().await {
            seen.fetch_add(1, Ordering::SeqCst);
            drop(sock);
        }
    });
    (port, accepted)
}

#[tokio::test]
async fn pinned_client_is_refused_in_server_mode() {
    let addr: SocketAddr = "127.0.0.1:8080".parse().unwrap();

    // The desktop app, and the core before the server installs its mode,
    // may pin a connection.
    let dir = tempfile::tempdir().unwrap();
    let desktop = new_state(dir.path(), true).await;
    assert!(ServerMode::install(&desktop, false).is_none());
    assert!(http::pinned_client(&desktop, "h.example", addr).is_some());
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path(), false).await;
    assert!(http::pinned_client(&state, "h.example", addr).is_some());

    // Server mode: none, not even for a client built before it was
    // installed, nor with private targets allowed.
    ServerMode::install(&state, false).expect("server mode installed");
    assert!(http::pinned_client(&state, "h.example", addr).is_none());
    assert!(http::pinned_client(&state, "other.example", addr).is_none());
    let dir = tempfile::tempdir().unwrap();
    let open = new_state(dir.path(), false).await;
    ServerMode::install(&open, true).expect("server mode installed");
    assert!(http::pinned_client(&open, "h.example", addr).is_none());
}

/// Names that resolve only to non-public addresses: loopback, private,
/// link-local (cloud metadata among them), carrier-grade NAT, IPv6 unique
/// local and link-local. IP literals resolve offline to themselves.
const NON_PUBLIC: [&str; 9] = [
    "localhost",
    "10.0.0.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "fd00::1",
    "fe80::1",
];

#[tokio::test]
async fn guarded_resolver_drops_private_addresses_of_untrusted_names() {
    let untrusted = NetGuard::new(false).resolver(None);
    for host in NON_PUBLIC {
        match lookup(untrusted.as_ref(), host).await {
            Err(Some(b)) => assert!(b.0.contains(host), "{host}: {}", b.0),
            other => panic!("{host} must be refused as a blocked target: {other:?}"),
        }
    }
    // A public address of the same untrusted resolver is kept.
    let public = lookup(untrusted.as_ref(), "93.184.216.34")
        .await
        .expect("a public address passes");
    assert_eq!(public, vec!["93.184.216.34:0".parse().unwrap()]);

    // With private targets allowed every one of them resolves to itself.
    let open = NetGuard::new(true).resolver(None);
    for host in &NON_PUBLIC[1..] {
        let addrs = lookup(open.as_ref(), host)
            .await
            .unwrap_or_else(|e| panic!("allow-private: {host} refused: {e:?}"));
        let ip: std::net::IpAddr = host.parse().unwrap();
        assert_eq!(addrs, vec![SocketAddr::new(ip, 0)], "{host}");
    }

    // The source's own host, or every host with private targets allowed,
    // resolves to its loopback addresses.
    let own = Authority {
        host: "localhost".into(),
        port: 8080,
    };
    for (what, resolver) in [
        ("trusted", NetGuard::new(false).resolver(Some(&own))),
        ("allow-private", NetGuard::new(true).resolver(None)),
    ] {
        let addrs = lookup(resolver.as_ref(), "localhost")
            .await
            .unwrap_or_else(|e| panic!("{what}: localhost refused: {e:?}"));
        assert!(!addrs.is_empty(), "{what}");
        assert!(
            addrs.iter().all(|a| a.ip().is_loopback()),
            "{what}: {addrs:?}"
        );
    }

    // Trust taken away (a redirect to another port of that name) applies
    // to every later lookup.
    let resolver = NetGuard::new(false).resolver(Some(&own));
    resolver.distrust();
    assert!(matches!(
        lookup(resolver.as_ref(), "localhost").await,
        Err(Some(_))
    ));
}

/// A server-mode client asked for `http://localhost:<port>/` never opens a
/// connection to the loopback listener there: the name is refused when the
/// client connects, not only when the URL was checked.
#[tokio::test]
async fn server_mode_clients_refuse_a_private_name_when_they_connect() {
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path(), false).await;
    ServerMode::install(&state, false).expect("server mode installed");
    let (port, accepted) = counting_listener().await;
    let err = http::guarded_client(&state, None)
        .get(format!("http://localhost:{port}/"))
        .send()
        .await
        .expect_err("a private name must be refused");
    assert!(
        http::find_blocked(&err).is_some(),
        "refused by the guard: {err:?}"
    );
    assert_eq!(accepted.load(Ordering::SeqCst), 0, "no connection was made");
}

#[test]
fn allow_private_targets_still_refuses_other_schemes_and_credentials() {
    let parse = |u: &str| Url::parse(u).unwrap();
    for refused in [
        "ftp://h.example/x",
        "file:///etc/passwd",
        "http://user:pw@h.example/x",
        "http://user@h.example/x",
        "https://:pw@10.0.0.1/x",
    ] {
        assert!(
            matches!(
                check_target(&parse(refused), None, true),
                Err(TargetError::Invalid(_))
            ),
            "{refused} must be refused with private targets allowed"
        );
    }
    // What the flag is for: private addresses and loopback names pass.
    for private in [
        "http://10.0.0.1/x",
        "http://127.0.0.1:8080/x",
        "http://localhost/x",
    ] {
        assert_eq!(
            check_target(&parse(private), None, true),
            Ok(()),
            "{private}"
        );
        assert!(
            matches!(
                check_target(&parse(private), None, false),
                Err(TargetError::Forbidden(_))
            ),
            "{private} is refused without the flag"
        );
    }
}
