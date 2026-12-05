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

use iptv_core::events::NoopSink;
use iptv_core::http::{self, check_target, NetGuard, ServerMode, TargetError};
use iptv_core::AppState;
use reqwest::dns::{Name, Resolve};
use std::net::SocketAddr;
use std::path::Path;
use std::sync::Arc;
use url::Url;

async fn new_state(dir: &Path) -> Arc<AppState> {
    AppState::new(dir.to_path_buf(), Arc::new(NoopSink), false)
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

#[tokio::test]
async fn pinned_client_is_refused_in_server_mode() {
    let addr: SocketAddr = "127.0.0.1:8080".parse().unwrap();
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path()).await;
    // Before the server installs its mode the core may pin a connection.
    assert!(http::pinned_client(&state, "h.example", addr).is_some());
    ServerMode::install(&state, false).expect("server mode installed");
    assert!(http::pinned_client(&state, "h.example", addr).is_none());

    // Allowing private targets changes nothing here.
    let dir = tempfile::tempdir().unwrap();
    let open = new_state(dir.path()).await;
    ServerMode::install(&open, true).expect("server mode installed");
    assert!(http::pinned_client(&open, "h.example", addr).is_none());
}

/// Untrusted names whose every address is loopback, private, link-local
/// (cloud metadata among them), carrier-grade NAT, unspecified, IPv6 unique
/// local or link-local are refused. `localhost` and IP literals resolve
/// offline; a name with both public and private answers cannot be made
/// offline, so dropping the private ones from a mixed answer is not covered.
#[tokio::test]
async fn guarded_resolver_drops_private_addresses_of_untrusted_names() {
    let untrusted = NetGuard::new(false).resolver(None);
    let open = NetGuard::new(true).resolver(None);
    for host in [
        "localhost",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "0.0.0.0",
        "fd00::1",
        "fe80::1",
    ] {
        match lookup(untrusted.as_ref(), host).await {
            Err(Some(_)) => {}
            other => panic!("{host} must be refused as a blocked target: {other:?}"),
        }
        // The guard's filter refused it, not the lookup.
        let found = lookup(open.as_ref(), host).await;
        assert!(found.is_ok(), "allow-private: {host}: {found:?}");
    }
    let public = lookup(untrusted.as_ref(), "93.184.216.34").await;
    assert_eq!(public.expect("a public address is kept").len(), 1);
}

/// A server-mode client asked for `http://localhost:<port>/` is refused by
/// the guard when it connects, not only when the URL was checked.
#[tokio::test]
async fn server_mode_clients_refuse_a_private_name_when_they_connect() {
    let dir = tempfile::tempdir().unwrap();
    let state = new_state(dir.path()).await;
    ServerMode::install(&state, false).expect("server mode installed");
    // Nothing listens there: an unguarded client fails on the connection.
    let port = std::net::TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let err = http::guarded_client(&state, None)
        .get(format!("http://localhost:{port}/"))
        .send()
        .await
        .expect_err("a private name must be refused");
    assert!(
        http::find_blocked(&err).is_some(),
        "refused by the guard: {err:?}"
    );
}

#[test]
fn allow_private_targets_still_refuses_other_schemes_and_credentials() {
    let check = |u: &str, allow_private| check_target(&Url::parse(u).unwrap(), None, allow_private);
    for refused in [
        "ftp://h.example/x",
        "http://user:pw@h.example/x",
        "http://user@h.example/x",
        "https://:pw@10.0.0.1/x",
    ] {
        assert!(
            matches!(check(refused, true), Err(TargetError::Invalid(_))),
            "{refused} must be refused with private targets allowed"
        );
    }
    // What the flag is for: a private address passes only with it.
    assert_eq!(check("http://10.0.0.1/x", true), Ok(()));
    assert!(matches!(
        check("http://10.0.0.1/x", false),
        Err(TargetError::Forbidden(_))
    ));
}
