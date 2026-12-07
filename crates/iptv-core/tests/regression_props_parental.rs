//! Property tests for a fixed parental-controls bug: a wrong-PIN lockout
//! counts from when the app answers, after any wait for the database, and
//! a PIN that waited past the end of a lockout is checked (aedf2906).

#[path = "m3u_support.rs"]
mod support;

use iptv_core::error::RpcErrorCode;
use iptv_core::model::ParentalStatus;
use iptv_core::parental;
use iptv_core::rpc::{build_router, RpcRouter};
use iptv_core::{AppState, RpcError};
use proptest::prelude::*;
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;

const PIN: &str = "2468";

fn block_on<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(f)
}

struct App {
    state: Arc<AppState>,
    router: RpcRouter,
    _dir: tempfile::TempDir,
}

async fn app() -> App {
    let support::Env { dir, state, .. } = support::env().await;
    let a = App {
        _dir: dir,
        state,
        router: build_router(),
    };
    a.dispatch("parental.setPin", json!({ "newPin": PIN }))
        .await
        .unwrap();
    a
}

impl App {
    async fn dispatch(&self, cmd: &str, args: Value) -> Result<Value, RpcError> {
        self.router.dispatch(self.state.clone(), cmd, args).await
    }

    async fn status(&self) -> ParentalStatus {
        serde_json::from_value(self.dispatch("parental.status", Value::Null).await.unwrap())
            .unwrap()
    }

    fn spawn(&self, args: Value) -> tokio::task::JoinHandle<Result<Value, RpcError>> {
        let (router, state) = (self.router.clone(), self.state.clone());
        tokio::spawn(async move { router.dispatch(state, "parental.unlock", args).await })
    }
}

/// Holds `AppState::db_write`'s gate, as a user write in front would, until
/// the returned sender is dropped.
async fn hold_write_gate(state: &Arc<AppState>) -> std::sync::mpsc::Sender<()> {
    let (holding, held) = tokio::sync::oneshot::channel::<()>();
    let (release, released) = std::sync::mpsc::channel::<()>();
    let state = state.clone();
    tokio::spawn(async move {
        state
            .db_write(move |_| {
                let _ = holding.send(());
                let _ = released.recv();
                Ok(())
            })
            .await
    });
    held.await.expect("the write in front holds the gate");
    release
}

/// The fifth wrong PIN waits `wait_ms` at the write gate (a user write in
/// front of it). The lockout it starts lasts its full 30 s from the answer.
async fn lockout_case(wait_ms: u64) -> Result<(), TestCaseError> {
    let a = app().await;
    for _ in 1..=4 {
        a.dispatch("parental.unlock", json!({"pin": "0000"}))
            .await
            .unwrap_err();
    }
    let gate = hold_write_gate(&a.state).await;
    let fifth = a.spawn(json!({"pin": "0000"}));
    tokio::time::sleep(Duration::from_millis(wait_ms)).await;
    prop_assert!(!fifth.is_finished(), "the check waits at the gate");
    drop(gate);
    let e = fifth
        .await
        .unwrap()
        .expect_err("the fifth wrong PIN is refused");
    prop_assert_eq!(e.code, RpcErrorCode::Conflict);
    prop_assert_eq!(e.details, Some(json!({"retryAfterSeconds": 30})));
    // Told 30 s, the status says the same right after the answer, and a
    // second before the lockout's end it still runs.
    prop_assert_eq!(
        a.status().await.retry_after_seconds,
        Some(30),
        "right after a {} ms wait at the gate",
        wait_ms
    );
    parental::advance_clock(&a.state, Duration::from_secs(29));
    prop_assert_eq!(
        a.status().await.retry_after_seconds,
        Some(1),
        "29 s after a {} ms wait at the gate",
        wait_ms
    );
    Ok(())
}

/// A lockout with `left_ms` to run; the right PIN waits at the gate
/// `left_ms + extra_ms`, past the lockout's end, and is checked.
async fn waited_out_case(left_ms: u64, extra_ms: u64) -> Result<(), TestCaseError> {
    let a = app().await;
    for _ in 1..=5 {
        a.dispatch("parental.unlock", json!({"pin": "0000"}))
            .await
            .unwrap_err();
    }
    parental::advance_clock(&a.state, Duration::from_millis(30_000 - left_ms));
    prop_assert!(a.status().await.retry_after_seconds.is_some());
    let gate = hold_write_gate(&a.state).await;
    let unlock = a.spawn(json!({"pin": PIN}));
    tokio::time::sleep(Duration::from_millis(left_ms + extra_ms)).await;
    prop_assert!(!unlock.is_finished(), "the check waits at the gate");
    drop(gate);
    let answer = unlock.await.unwrap();
    prop_assert!(
        answer.is_ok(),
        "refused after waiting out a lockout with {} ms left: {:?}",
        left_ms,
        answer
    );
    let s: ParentalStatus = serde_json::from_value(answer.unwrap()).unwrap();
    prop_assert!(s.unlocked);
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 5,
        max_shrink_iters: 4,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    #[test]
    fn lockout_lasts_its_full_time_from_the_answer_after_any_database_wait(
        wait_ms in 1_100u64..2_500,
    ) {
        block_on(lockout_case(wait_ms))?;
    }

    #[test]
    fn pin_that_waits_out_a_lockout_at_the_database_is_checked(
        left_ms in 300u64..1_200,
        extra_ms in 300u64..800,
    ) {
        block_on(waited_out_case(left_ms, extra_ms))?;
    }
}

/// The concrete cases from the fix's tests: a 1.5 s wait at the gate, and a
/// PIN queued with about 1 s of the lockout left that waits 2 s.
#[test]
fn lockout_and_waited_out_pin_for_the_fixed_cases() {
    block_on(lockout_case(1_500)).unwrap();
    block_on(waited_out_case(1_000, 1_000)).unwrap();
}
