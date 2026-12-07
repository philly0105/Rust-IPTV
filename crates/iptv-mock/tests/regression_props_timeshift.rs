//! Property test for a fixed mock bug: an Xtream timeshift `.ts` was one
//! 32 s pass of the live loop whatever the programme's length, so a player
//! continuing past it got a 416 (4863f3b6).

use iptv_mock::media::live_segment;
use proptest::prelude::*;
use reqwest::header;

async fn spawn() -> (String, tokio::sync::oneshot::Sender<()>) {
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
    (base, tx)
}

/// Asks for `n` bytes at `at` (a fraction of the archive, in thousandths)
/// of a `minutes`-long archive and checks they are the live segments' bytes
/// at that place, with the programme's whole length as the total.
async fn range_case(minutes: u64, at: u64, n: u64) -> Result<(), TestCaseError> {
    let (base, _stop) = spawn().await;
    // Two-second segments, as the live stream has.
    let whole: Vec<u8> = (0..minutes * 30).flat_map(live_segment).collect();
    let len = whole.len() as u64;
    let from = (len * at / 1000).min(len - 1);
    let to = (from + n - 1).min(len - 1);
    let url = format!("{base}/xtream/timeshift/demo/secret/{minutes}/2026-01-01:10-00/101.ts");
    let r = reqwest::Client::new()
        .get(&url)
        .header(header::RANGE, format!("bytes={from}-{to}"))
        .send()
        .await
        .unwrap();
    prop_assert_eq!(r.status().as_u16(), 206, "bytes {}-{} of {}", from, to, len);
    prop_assert_eq!(
        r.headers()[header::CONTENT_RANGE].to_str().unwrap(),
        format!("bytes {from}-{to}/{len}")
    );
    let body = r.bytes().await.unwrap();
    prop_assert!(
        body[..] == whole[from as usize..=to as usize],
        "bytes {}-{} differ from the live segments",
        from,
        to
    );
    Ok(())
}

fn block_on<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(f)
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 24,
        max_shrink_iters: 32,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// Any range of a timeshift archive, past the loop's 32 s pass too, is
    /// served from a body as long as the programme asked for.
    #[test]
    fn timeshift_ts_serves_any_range_of_the_whole_programme(
        minutes in 1u64..=3,
        at in 0u64..1000,
        n in 1u64..65_536,
    ) {
        block_on(range_case(minutes, at, n))?;
    }
}

/// The concrete case from the fix: two minutes, continued from the end of
/// one pass of the loop.
#[test]
fn timeshift_ts_continues_after_one_pass() {
    let pass: u64 = iptv_mock::media::LIVE_SEGMENTS
        .iter()
        .map(|s| s.len() as u64)
        .sum();
    let len: u64 = (0..60).map(|n| live_segment(n).len() as u64).sum();
    // `at` in thousandths of the archive: the first byte past the pass.
    let at = (pass * 1000).div_ceil(len);
    block_on(range_case(2, at, 188)).unwrap();
}
