//! Property tests for the connection budget: the pure budget functions,
//! the admission paths (holds, starts, extra and mirror connections,
//! preemption) run as operation sequences against the real [`Inner`], and
//! [`TaskCtl::set_held`]'s bookkeeping.

use super::*;
use proptest::prelude::*;

const SOURCES: [&str; 2] = ["a", "b"];

fn known_limit(mgr: &DownloadManager, source: &str, limit: Option<i64>) {
    let mut inner = mgr.inner.lock();
    inner.limits.insert(source.into(), Limit::Known(limit));
    inner.info.insert(
        source.into(),
        Info::Known {
            probeable: false,
            record: None,
        },
    );
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(4096))]

    /// A reported limit is never exceeded, keeps one connection free when
    /// it has two or more, and leaves playback and recordings theirs; no
    /// limit (or zero, or a negative one) gives [`MAX_CONCURRENT`].
    #[test]
    fn download_budget_stays_within_the_limit(
        limit in prop::option::of(prop_oneof![any::<i64>(), -4i64..70]),
        playing in 0usize..80,
        recording in 0usize..80,
    ) {
        let b = download_budget(limit, playing, recording);
        match limit.filter(|l| *l > 0) {
            None => prop_assert_eq!(b, MAX_CONCURRENT),
            Some(l) => {
                let l = usize::try_from(l).unwrap();
                let others = playing + recording;
                prop_assert!(b <= l);
                if l >= 2 {
                    prop_assert!(b < l, "one connection stays free");
                }
                prop_assert!(b + others <= l.max(others));
            }
        }
    }

    /// A learned limit keeps no connection free but never gives more than
    /// playback and recordings leave, and nothing for a negative one.
    #[test]
    fn learned_budget_stays_within_the_limit(
        learned in prop_oneof![any::<i64>(), -4i64..70],
        playing in 0usize..80,
        recording in 0usize..80,
    ) {
        let b = learned_download_budget(learned, playing, recording);
        let l = usize::try_from(learned).unwrap_or(0);
        prop_assert!(b <= l);
        prop_assert!(b + playing + recording <= l.max(playing + recording));
    }
}

#[derive(Debug, Clone)]
enum Op {
    /// [`DownloadManager::try_hold`].
    Hold(usize),
    /// Drops the n-th live hold.
    Release(usize),
    /// A queued row starts on a source when [`Inner::has_room`] says so,
    /// as [`pump`] does.
    Start(usize),
    /// A running transfer takes what [`DownloadManager::allowance_on`]
    /// gives on a source, as the segment engine does.
    Grow(usize, usize),
    /// A running transfer ends.
    End(usize),
    Play(usize),
    StopPlaying(usize),
    Record(usize),
    EndRecording(usize),
}

fn op() -> impl Strategy<Value = Op> {
    let s = 0..SOURCES.len();
    prop_oneof![
        3 => s.clone().prop_map(Op::Hold),
        2 => any::<usize>().prop_map(Op::Release),
        3 => s.clone().prop_map(Op::Start),
        5 => (any::<usize>(), s.clone()).prop_map(|(i, s)| Op::Grow(i, s)),
        2 => any::<usize>().prop_map(Op::End),
        1 => s.clone().prop_map(Op::Play),
        1 => s.clone().prop_map(Op::StopPlaying),
        1 => s.clone().prop_map(Op::Record),
        1 => s.prop_map(Op::EndRecording),
    ]
}

/// Whether a known limit applies to `source` (else the unknown-limit
/// rules: one connection beside nothing else).
fn limited(inner: &Inner, source: &str, policy: &Policy) -> bool {
    matches!(inner.effective(source, policy), Some((Some(_), _)))
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(1024))]

    /// Every grant (a hold, a start, an extra connection on a transfer's
    /// own source, a mirror connection) leaves the source within its
    /// budget; after preemption the whole transfers that keep running fit
    /// the budget; once everything ends nothing is counted.
    #[test]
    fn grants_stay_within_the_budget(
        limits in prop::collection::vec(prop::option::of(1i64..6), SOURCES.len()),
        ops in prop::collection::vec(op(), 1..60),
    ) {
        let mgr = DownloadManager::default();
        for (s, l) in SOURCES.iter().zip(&limits) {
            known_limit(&mgr, s, *l);
        }
        let policy = mgr.policy();
        let mut holds: Vec<ConnHold> = Vec::new();
        let mut ids: Vec<i64> = Vec::new();
        let mut next_id = 0i64;
        let mut recording: HashMap<&str, usize> = HashMap::new();
        for op in ops {
            let now = Instant::now();
            match op {
                Op::Hold(s) => {
                    let source = SOURCES[s];
                    if let Some(h) = mgr.try_hold(source, HoldPurpose::Verify) {
                        holds.push(h);
                        let inner = mgr.inner.lock();
                        let used = inner.used(source);
                        if limited(&inner, source, &policy) {
                            let budget = inner.budget(source, now, &policy).unwrap();
                            prop_assert!(used <= budget, "hold: {used} > {budget}");
                        } else {
                            prop_assert_eq!(used, 1);
                        }
                    }
                }
                Op::Release(i) => {
                    if !holds.is_empty() {
                        holds.swap_remove(i % holds.len());
                    }
                }
                Op::Start(s) => {
                    let source = SOURCES[s];
                    let mut inner = mgr.inner.lock();
                    if inner.has_room(source, now, &policy) {
                        let ctl = Arc::new(TaskCtl::placed(
                            inner.started,
                            source.into(),
                            source.into(),
                            None,
                        ));
                        inner.started += 1;
                        inner.active.insert(next_id, ctl);
                        ids.push(next_id);
                        next_id += 1;
                        let used = inner.used(source);
                        let budget = inner.budget(source, now, &policy).unwrap();
                        prop_assert!(used <= budget, "start: {used} > {budget}");
                    }
                }
                Op::Grow(i, s) => {
                    if ids.is_empty() {
                        continue;
                    }
                    let source = SOURCES[s];
                    let ctl = mgr.inner.lock().active[&ids[i % ids.len()]].clone();
                    if ctl.token.is_cancelled() {
                        continue;
                    }
                    let before = ctl.held(source);
                    let n = mgr.allowance_on(&ctl, source);
                    ctl.set_held(source, n);
                    let own = source == ctl.source;
                    // Its own source always keeps the one connection its
                    // start was admitted with.
                    let extra = if own { n >= 2 } else { n >= 1 };
                    if n > before && extra {
                        let inner = mgr.inner.lock();
                        let used = inner.used(source);
                        if limited(&inner, source, &policy) {
                            let budget = inner.budget(source, now, &policy).unwrap();
                            prop_assert!(
                                used <= budget,
                                "grow {source} own={own}: {used} > {budget}"
                            );
                        } else {
                            prop_assert!(!own, "an unknown limit never splits");
                            prop_assert_eq!(used, 1);
                        }
                    }
                }
                Op::End(i) => {
                    if !ids.is_empty() {
                        let id = ids.swap_remove(i % ids.len());
                        mgr.inner.lock().active.remove(&id);
                    }
                }
                Op::Play(s) => {
                    mgr.inner.lock().leases.insert(
                        format!("player-{s}"),
                        Lease {
                            sources: vec![SOURCES[s].into()],
                            until: now + Duration::from_secs(600),
                        },
                    );
                }
                Op::StopPlaying(s) => {
                    mgr.inner.lock().leases.remove(&format!("player-{s}"));
                }
                Op::Record(s) => {
                    *mgr.inner.lock().recordings.entry(SOURCES[s].into()).or_default() += 1;
                    *recording.entry(SOURCES[s]).or_default() += 1;
                }
                Op::EndRecording(s) => {
                    let n = recording.entry(SOURCES[s]).or_default();
                    if *n > 0 {
                        *n -= 1;
                        let mut inner = mgr.inner.lock();
                        let left = inner.recordings.get_mut(SOURCES[s]).unwrap();
                        *left -= 1;
                        if *left == 0 {
                            inner.recordings.remove(SOURCES[s]);
                        }
                    }
                }
            }
            // What `pump` does after every change: transfers over the
            // budget yield, and the yielded ones end.
            let inner = mgr.inner.lock();
            let _ = inner.preempt(now, &policy);
            for source in SOURCES {
                let running = inner
                    .active
                    .values()
                    .filter(|c| {
                        c.source == source
                            && !c.token.is_cancelled()
                            && held_on(c, source) > 0
                    })
                    .count();
                let budget = inner.budget(source, now, &policy).unwrap();
                prop_assert!(running <= budget, "preempt {source}: {running} > {budget}");
            }
            drop(inner);
            let mut inner = mgr.inner.lock();
            let yielded: Vec<i64> = inner
                .active
                .iter()
                .filter(|(_, c)| c.token.is_cancelled())
                .map(|(id, _)| *id)
                .collect();
            for id in yielded {
                inner.active.remove(&id);
                ids.retain(|i| *i != id);
            }
        }
        holds.clear();
        mgr.inner.lock().active.clear();
        let mut inner = mgr.inner.lock();
        for source in SOURCES {
            prop_assert_eq!(inner.used(source), 0);
        }
        inner.expire(Instant::now());
        prop_assert!(inner.holds.is_empty());
    }

    /// `connections` is always the sum of the holdings; the authority
    /// stays first, every other entry holds at least one connection, no
    /// source is listed twice, and `set_held` reports exactly when the sum
    /// went down.
    #[test]
    fn holdings_always_sum_into_connections(
        steps in prop::collection::vec((0usize..4, 0usize..10), 1..40),
    ) {
        let names = ["a", "b", "c", "d"];
        let ctl = TaskCtl::detached("a");
        for (s, n) in steps {
            let before = ctl.connections();
            let down = ctl.set_held(names[s], n);
            let holdings = ctl.holdings();
            let sum: usize = holdings.iter().map(|(_, n)| n).sum();
            prop_assert_eq!(ctl.connections(), sum);
            prop_assert_eq!(down, sum < before);
            prop_assert_eq!(holdings[0].0.as_str(), "a");
            prop_assert!(holdings[1..].iter().all(|(_, n)| *n > 0));
            let mut seen: Vec<&str> = holdings.iter().map(|(s, _)| s.as_str()).collect();
            seen.sort_unstable();
            seen.dedup();
            prop_assert_eq!(seen.len(), holdings.len());
            prop_assert_eq!(ctl.held(names[s]), n);
        }
    }
}

async fn test_state() -> (tempfile::TempDir, Arc<AppState>) {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(
        dir.path().to_path_buf(),
        Arc::new(crate::events::NoopSink),
        false,
    )
    .await
    .unwrap();
    (dir, state)
}

/// A one-connection source with a download on it: opening a stream there
/// asks the download to yield and waits for it to let go.
fn busy(mgr: &DownloadManager, source: &str, id: i64) {
    if !mgr.inner.lock().limits.contains_key(source) {
        known_limit(mgr, source, Some(1));
    }
    mgr.inner
        .lock()
        .active
        .insert(id, TaskCtl::detached(source));
}

/// Regression: the media proxy's request future is dropped when the client
/// goes away, often while [`open_stream`] still waits for a download to
/// yield. The stream it counted must not stay counted.
#[tokio::test(start_paused = true)]
async fn a_cancelled_open_stream_counts_nothing() {
    let (_dir, state) = test_state().await;
    let mgr = manager(&state);
    busy(&mgr, "s", 1);
    let open = tokio::time::timeout(Duration::from_millis(100), open_stream(&state, "s")).await;
    assert!(open.is_err(), "still waiting for the download to yield");
    assert_eq!(mgr.inner.lock().streams.get("s"), None);
}

/// Regression: a recording task aborted while [`hold_recording`] waits must
/// not leave its recording counted against the source.
#[tokio::test(start_paused = true)]
async fn a_cancelled_hold_recording_counts_nothing() {
    let (_dir, state) = test_state().await;
    let mgr = manager(&state);
    busy(&mgr, "s", 1);
    let hold = tokio::time::timeout(Duration::from_millis(100), hold_recording(&state, "s")).await;
    assert!(hold.is_err(), "still waiting for the download to yield");
    assert_eq!(mgr.inner.lock().recordings.get("s"), None);
}

#[derive(Debug, Clone)]
enum HoldOp {
    OpenStream,
    /// [`open_stream`] dropped while it waits.
    CancelStream,
    DropStream(usize),
    HoldRecording,
    /// [`hold_recording`] dropped while it waits.
    CancelRecording,
    DropRecording(usize),
}

fn hold_op() -> impl Strategy<Value = HoldOp> {
    prop_oneof![
        Just(HoldOp::OpenStream),
        Just(HoldOp::CancelStream),
        any::<usize>().prop_map(HoldOp::DropStream),
        Just(HoldOp::HoldRecording),
        Just(HoldOp::CancelRecording),
        any::<usize>().prop_map(HoldOp::DropRecording),
    ]
}

/// The proxy's stream count and the recording count of a source always
/// equal the holds alive, whichever calls finished, were dropped while
/// waiting, or were dropped later; a zero count leaves no entry.
#[test]
fn stream_and_recording_counts_follow_live_holds() {
    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .start_paused(true)
        .build()
        .unwrap();
    let (_dir, state) = rt.block_on(test_state());
    let mgr = manager(&state);
    let case = std::sync::atomic::AtomicUsize::new(0);
    let mut runner = proptest::test_runner::TestRunner::new(ProptestConfig {
        failure_persistence: None,
        ..ProptestConfig::with_cases(256)
    });
    let ops = prop::collection::vec(hold_op(), 1..24);
    let result = runner.run(&ops, |ops| {
        // A source of its own per run, shrinking runs included.
        let source = format!("s{}", case.fetch_add(1, Ordering::Relaxed));
        rt.block_on(async {
            let mut streams: Vec<StreamHold> = Vec::new();
            let mut recordings: Vec<RecordingHold> = Vec::new();
            for (step, op) in ops.into_iter().enumerate() {
                let id = i64::try_from(step).unwrap();
                match op {
                    HoldOp::OpenStream => streams.push(open_stream(&state, &source).await),
                    HoldOp::HoldRecording => {
                        recordings.push(hold_recording(&state, &source).await);
                    }
                    HoldOp::CancelStream => {
                        busy(&mgr, &source, id);
                        let open = open_stream(&state, &source);
                        let _ = tokio::time::timeout(Duration::from_millis(100), open).await;
                    }
                    HoldOp::CancelRecording => {
                        busy(&mgr, &source, id);
                        let hold = hold_recording(&state, &source);
                        let _ = tokio::time::timeout(Duration::from_millis(100), hold).await;
                    }
                    HoldOp::DropStream(i) => {
                        if !streams.is_empty() {
                            streams.swap_remove(i % streams.len());
                        }
                    }
                    HoldOp::DropRecording(i) => {
                        if !recordings.is_empty() {
                            recordings.swap_remove(i % recordings.len());
                        }
                    }
                }
                mgr.inner.lock().active.clear();
                let inner = mgr.inner.lock();
                prop_assert_eq!(
                    inner.streams.get(&source).copied().unwrap_or(0),
                    streams.len()
                );
                prop_assert_eq!(
                    inner.recordings.get(&source).copied().unwrap_or(0),
                    recordings.len()
                );
                prop_assert_ne!(inner.streams.get(&source), Some(&0));
                prop_assert_ne!(inner.recordings.get(&source), Some(&0));
            }
            Ok(())
        })
    });
    if let Err(e) = result {
        panic!("{e}");
    }
}
