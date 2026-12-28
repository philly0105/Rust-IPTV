//! The thread that parses and frees big portal answers (`get_all_channels`,
//! the bulk `get_epg_info`: tens of MB of JSON, over a million small
//! allocations). On a runtime worker either step stopped every request and
//! stream that worker serves, for 0.6 s with 20,000 channels on one core.
//!
//! One thread, not the blocking pool: glibc gives threads separate heaps and
//! keeps what each one freed, so parsing on whichever pool thread was idle
//! left a 20,000-channel portal's server at 1.5 GB instead of 0.6 GB after
//! four guide loads. Jobs run in order, so an old guide is freed before a
//! newer one is parsed, and repeated calls cannot pile up threads.

use crate::error::{CoreError, CoreResult};
use once_cell::sync::Lazy;
use std::panic::{catch_unwind, resume_unwind, AssertUnwindSafe};
use std::sync::mpsc::{channel, Sender};
use tokio::sync::oneshot;

type Job = Box<dyn FnOnce() + Send>;

static JOBS: Lazy<Sender<Job>> = Lazy::new(|| {
    let (jobs, queue) = channel::<Job>();
    let thread = std::thread::Builder::new().name("stalker-answers".into());
    // Not started: `queue` is dropped, and `submit` runs jobs in place.
    if let Err(err) = thread.spawn(move || queue.into_iter().for_each(|job| job())) {
        tracing::warn!(error = %err, "could not start the Stalker answer thread");
    }
    jobs
});

fn submit(job: Job) {
    if let Err(unsent) = JOBS.send(job) {
        (unsent.0)();
    }
}

/// Runs `parse` on the thread. Skipped when the caller is gone by its turn;
/// a caller that goes away later leaves the result to be freed there.
pub(super) async fn run<T: Send + 'static>(
    parse: impl FnOnce() -> T + Send + 'static,
) -> CoreResult<T> {
    let (tx, rx) = oneshot::channel();
    submit(Box::new(move || {
        if !tx.is_closed() {
            let _ = tx.send(catch_unwind(AssertUnwindSafe(parse)));
        }
    }));
    match rx.await {
        Ok(Ok(parsed)) => Ok(parsed),
        // A panic goes on in the caller, as when the caller parsed: its text
        // never becomes part of an error message.
        Ok(Err(panic)) => resume_unwind(panic),
        Err(_) => Err(CoreError::Other(anyhow::anyhow!(
            "the Stalker answer thread stopped"
        ))),
    }
}

/// Frees a parsed answer on the thread.
pub(super) fn free<T: Send + 'static>(answer: T) {
    submit(Box::new(move || drop(answer)));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    #[tokio::test]
    async fn jobs_run_in_order_and_abandoned_ones_are_skipped() {
        let ran = Arc::new(AtomicUsize::new(0));
        let count = |ran: &Arc<AtomicUsize>| {
            let ran = ran.clone();
            move || ran.fetch_add(1, Ordering::SeqCst)
        };
        let (open, gate) = channel::<()>();
        submit(Box::new(move || gate.recv().unwrap()));

        // Callers that give up while the thread is busy.
        let calls: Vec<_> = (0..20).map(|_| tokio::spawn(run(count(&ran)))).collect();
        tokio::task::yield_now().await;
        for call in calls {
            call.abort();
            assert!(call.await.unwrap_err().is_cancelled());
        }
        let freed = Arc::new(());
        free(freed.clone());
        let last = tokio::spawn(run(count(&ran)));
        tokio::task::yield_now().await;
        assert_eq!(Arc::strong_count(&freed), 2, "freed by the caller");

        open.send(()).unwrap();
        assert_eq!(last.await.unwrap().unwrap(), 0, "an abandoned job ran");
        assert_eq!(Arc::strong_count(&freed), 1);
    }

    /// The caller's task panics, as when it parsed itself, and the thread
    /// goes on.
    #[tokio::test]
    async fn a_panic_reaches_the_caller_only() {
        let failed = tokio::spawn(run(|| std::panic::panic_any("boom"))).await;
        let panic = failed.unwrap_err().into_panic();
        assert_eq!(panic.downcast_ref::<&str>(), Some(&"boom"));
        assert_eq!(run(|| 7).await.unwrap(), 7);
    }
}
