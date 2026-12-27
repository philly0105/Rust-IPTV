//! What the cache remembers about failed fetches, so a broken poster wall
//! does not ask its host again on every scroll.
//!
//! Most failures say something lasting about one image (404, not an image,
//! too large, 403, 500) and hold for [`FAILURE_TTL`]. A dropped or refused
//! connection and a 502 to 504 ([`ImageErrorKind::Broken`]) say something
//! passing about its host, and holding those for as long kept pictures away
//! for ten minutes after a hiccup of seconds. They are retried sooner, in a
//! way that costs a host that stays down next to nothing:
//!
//! - Per host, one fetch at a time tries again, after [`RETRY_FIRST`] and
//!   then twice as long after each try, up to [`FAILURE_TTL`]. Requests for
//!   the host's other failed images wait for that try
//!   ([`Failures::try_in_flight`]).
//! - Once the host has answered, its images that failed before that are
//!   fetched again.
//! - Per image, the same growing delay applies, so one image that stays
//!   broken on a host that works is not asked for each time another loads.
//!   Only a try that found the host back lets the images of that outage go
//!   before their own first delay is over.
//!
//! Images that have not failed are not held back here; a host that stops
//! answering altogether is the breaker's job (`breaker.rs`).

use super::breaker::HostKey;
use super::{FlightFuture, ImageError, ImageErrorKind, FAILURE_TTL};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

/// How long a broken-off fetch is remembered before the first retry.
pub const RETRY_FIRST: Duration = Duration::from_secs(30);
/// The first delay set by `imagecache::set_retry_first_for_tests`, in ms; 0
/// means [`RETRY_FIRST`].
pub(super) static RETRY_FIRST_MS: AtomicU64 = AtomicU64::new(0);
/// Failed images remembered at most (the ones past their time go first).
const MAX_FAILURES: usize = 4096;
/// Hosts tracked at most.
const MAX_HOSTS: usize = 1024;

/// The delay after the `n`th failure in a row (from 1).
fn delay(n: u32) -> Duration {
    let first = match RETRY_FIRST_MS.load(Ordering::Relaxed) {
        0 => RETRY_FIRST,
        ms => Duration::from_millis(ms),
    };
    first
        .saturating_mul(2u32.saturating_pow(n.saturating_sub(1).min(16)))
        .min(FAILURE_TTL)
}

/// One failed image.
struct Failed {
    at: Instant,
    err: ImageError,
    /// Its host, for a failure that is retried early.
    host: Option<HostKey>,
    /// Failures in a row, counted for those.
    times: u32,
}

/// A host with broken-off fetches.
#[derive(Default)]
struct Host {
    /// When it last answered.
    answered: Option<Instant>,
    /// When a try last found it back.
    recovered: Option<Instant>,
    /// Set while it is failing: when the next try may go out.
    next_try: Option<Instant>,
    /// Tries since it began to fail, the first failure included.
    tries: u32,
    /// The latest try.
    trying: Option<FlightFuture>,
}

/// What to do with a request that missed the cache.
pub(super) enum Verdict {
    /// Fetch it.
    Fetch,
    /// Fetch it: it is its host's next try ([`Failures::trying`]).
    Try(HostKey),
    /// Answer with the remembered failure.
    Refuse(ImageError),
}

#[derive(Default)]
pub(super) struct Failures {
    /// By flight key.
    images: HashMap<String, Failed>,
    hosts: HashMap<HostKey, Host>,
}

impl Host {
    fn is_trying(&self) -> bool {
        self.trying.as_ref().is_some_and(|f| f.peek().is_none())
    }
}

impl Failures {
    /// The fetch that tries `flight_key`'s host right now, when its outcome
    /// may let this image go too.
    pub(super) fn try_in_flight(&self, flight_key: &str, now: Instant) -> Option<FlightFuture> {
        let failed = self.images.get(flight_key)?;
        let host = self.hosts.get(failed.host.as_ref()?)?;
        let may_go = failed.times == 1 || now.duration_since(failed.at) >= delay(failed.times);
        host.trying.clone().filter(|_| may_go && host.is_trying())
    }

    /// Whether a request for `flight_key` may ask its host now.
    pub(super) fn check(&mut self, flight_key: &str, now: Instant) -> Verdict {
        let Some(failed) = self.images.get(flight_key) else {
            return Verdict::Fetch;
        };
        let age = now.duration_since(failed.at);
        let Some(host_key) = &failed.host else {
            if age < FAILURE_TTL {
                return Verdict::Refuse(failed.err.clone());
            }
            self.images.remove(flight_key);
            return Verdict::Fetch;
        };
        let own_delay_over = age >= delay(failed.times);
        let Some(host) = self.hosts.get_mut(host_key) else {
            return if own_delay_over {
                Verdict::Fetch
            } else {
                Verdict::Refuse(failed.err.clone())
            };
        };
        let since = |at: Option<Instant>| at.is_some_and(|at| at >= failed.at);
        let first = failed.times == 1;
        if (own_delay_over && since(host.answered)) || (first && since(host.recovered)) {
            return Verdict::Fetch;
        }
        if !own_delay_over || host.is_trying() || host.next_try.is_some_and(|at| now < at) {
            return Verdict::Refuse(failed.err.clone());
        }
        host.tries = host.tries.saturating_add(1);
        host.next_try = Some(now + delay(host.tries));
        Verdict::Try(host_key.clone())
    }

    /// `fut` is the try that [`Verdict::Try`] let out for `host`.
    pub(super) fn trying(&mut self, host: &HostKey, fut: FlightFuture) {
        if let Some(h) = self.hosts.get_mut(host) {
            h.trying = Some(fut);
        }
    }

    /// `host` answered a fetch: with an image, or with a failure that says
    /// something about the image alone.
    pub(super) fn answered(&mut self, host: &HostKey, now: Instant) {
        // Only hosts with broken-off fetches are tracked.
        if let Some(h) = self.hosts.get_mut(host) {
            let found_back = h.tries > 1;
            *h = Host {
                answered: Some(now),
                recovered: if found_back { Some(now) } else { h.recovered },
                ..Host::default()
            };
        }
    }

    /// Remembers the failure of a flight. `host` is the one asked.
    pub(super) fn remember(
        &mut self,
        flight_key: &str,
        host: Option<HostKey>,
        err: &ImageError,
        now: Instant,
    ) {
        let host = host.filter(|_| err.kind == ImageErrorKind::Broken);
        if let Some(key) = &host {
            if self.hosts.len() >= MAX_HOSTS && !self.hosts.contains_key(key) {
                self.hosts.retain(|_, h| h.next_try.is_some());
                if self.hosts.len() >= MAX_HOSTS {
                    self.hosts.clear();
                }
            }
            let h = self.hosts.entry(key.clone()).or_default();
            if h.next_try.is_none() {
                h.tries = 1;
                h.next_try = Some(now + delay(1));
            }
        }
        if self.images.len() >= MAX_FAILURES {
            self.images
                .retain(|_, f| now.duration_since(f.at) < FAILURE_TTL);
        }
        if self.images.len() >= MAX_FAILURES {
            if let Some(oldest) = self
                .images
                .iter()
                .min_by_key(|(_, f)| f.at)
                .map(|(k, _)| k.clone())
            {
                self.images.remove(&oldest);
            }
        }
        // A failure long after the last one starts a new row.
        let times = self
            .images
            .get(flight_key)
            .filter(|f| now.duration_since(f.at) < FAILURE_TTL * 2)
            .map_or(1, |f| f.times.saturating_add(1));
        self.images.insert(
            flight_key.to_owned(),
            Failed {
                at: now,
                err: err.clone(),
                host,
                times,
            },
        );
    }

    /// Forgets `flight_key`'s failure: it loaded.
    pub(super) fn loaded(&mut self, flight_key: &str) {
        self.images.remove(flight_key);
    }

    /// Forgets everything (`images.clear`: "try again").
    pub(super) fn clear(&mut self) {
        self.images.clear();
        self.hosts.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::super::{Authority, FlightResult};
    use super::*;
    use futures::future::FutureExt;

    const SECOND: Duration = Duration::from_secs(1);

    fn host() -> HostKey {
        let authority = Authority {
            host: "art.example".to_owned(),
            port: 80,
        };
        (authority, String::new())
    }

    fn err(kind: ImageErrorKind) -> ImageError {
        ImageError::new(kind, "m")
    }

    fn fail(f: &mut Failures, image: &str, now: Instant) {
        f.remember(image, Some(host()), &err(ImageErrorKind::Broken), now);
    }

    /// Requests that reach the host when `images` are asked for every second
    /// for `secs` and every fetch fails, the first ones at 0 s included.
    fn asked(images: usize, secs: u32) -> Vec<u32> {
        let mut f = Failures::default();
        let t0 = Instant::now();
        let mut out = Vec::new();
        for s in 0..=secs {
            let now = t0 + SECOND * s;
            for i in 0..images {
                let key = format!("i{i}");
                if !matches!(f.check(&key, now), Verdict::Refuse(_)) {
                    out.push(s);
                    fail(&mut f, &key, now);
                }
            }
        }
        out
    }

    #[test]
    fn a_host_that_stays_down_gets_one_try_at_a_time_and_ever_later() {
        let tries = [30, 90, 210, 450, 930, 1530, 2130, 2730, 3330];
        for images in [1, 28] {
            let mut expected = vec![0; images];
            expected.extend(tries);
            assert_eq!(asked(images, 3600), expected, "{images} images");
        }
    }

    #[test]
    fn the_images_of_an_outage_go_once_a_try_found_the_host_back() {
        let mut f = Failures::default();
        let t0 = Instant::now();
        fail(&mut f, "a", t0);
        // The outage's last picture failed later: its own 30 s are not over.
        fail(&mut f, "b", t0 + SECOND * 20);
        let now = t0 + SECOND * 30;
        assert!(matches!(f.check("b", now), Verdict::Refuse(_)));
        assert!(matches!(f.check("a", now), Verdict::Try(h) if h == host()));
        assert!(matches!(f.check("b", now), Verdict::Refuse(_)));
        f.answered(&host(), now);
        assert!(matches!(f.check("b", now), Verdict::Fetch));
    }

    #[test]
    fn a_request_waits_only_for_a_try_that_is_still_out() {
        let mut f = Failures::default();
        let t0 = Instant::now();
        fail(&mut f, "a", t0);
        fail(&mut f, "b", t0);
        let now = t0 + SECOND * 30;
        assert!(f.try_in_flight("b", now).is_none());
        assert!(matches!(f.check("a", now), Verdict::Try(_)));
        let (tx, rx) = futures::channel::oneshot::channel::<FlightResult>();
        let fut: FlightFuture = rx.map(|r| r.unwrap()).boxed().shared();
        f.trying(&host(), fut.clone());
        assert!(f.try_in_flight("b", now).is_some());
        assert!(f.try_in_flight("new", now).is_none());
        assert!(matches!(f.check("new", now), Verdict::Fetch));
        // Slower than the next delay: still one at a time.
        assert!(matches!(
            f.check("b", now + SECOND * 90),
            Verdict::Refuse(_)
        ));
        tx.send(Err(err(ImageErrorKind::Broken))).unwrap();
        let _ = fut.now_or_never();
        assert!(f.try_in_flight("b", now).is_none());
    }

    #[test]
    fn an_image_broken_on_a_working_host_is_asked_for_ever_less_often() {
        let mut f = Failures::default();
        let t0 = Instant::now();
        let mut asked = Vec::new();
        for s in 0..=1200 {
            let now = t0 + SECOND * s;
            // Another image of the host loads every second.
            f.answered(&host(), now);
            if matches!(f.check("bad", now), Verdict::Fetch) {
                asked.push(s);
                fail(&mut f, "bad", now);
            }
        }
        assert_eq!(asked, [0, 30, 90, 210, 450, 930]);
    }

    #[test]
    fn other_failures_hold_for_the_full_time_whatever_the_host_does() {
        for kind in [
            ImageErrorKind::NotFound,
            ImageErrorKind::NotImage,
            ImageErrorKind::TooLarge,
            ImageErrorKind::Upstream,
            ImageErrorKind::NoAnswer,
        ] {
            let mut f = Failures::default();
            let t0 = Instant::now();
            f.remember("a", Some(host()), &err(kind), t0);
            f.answered(&host(), t0 + SECOND);
            let last = t0 + FAILURE_TTL - SECOND;
            assert!(matches!(f.check("a", last), Verdict::Refuse(e) if e.kind == kind));
            assert!(matches!(f.check("a", t0 + FAILURE_TTL), Verdict::Fetch));
        }
    }

    #[test]
    fn loading_and_clearing_forget() {
        let mut f = Failures::default();
        let t0 = Instant::now();
        fail(&mut f, "a", t0);
        f.loaded("a");
        assert!(matches!(f.check("a", t0), Verdict::Fetch));
        fail(&mut f, "a", t0);
        f.clear();
        assert!(matches!(f.check("a", t0), Verdict::Fetch));
        fail(&mut f, "a", t0);
        assert!(matches!(f.check("a", t0 + RETRY_FIRST), Verdict::Try(_)));
    }

    #[test]
    fn the_maps_stay_bounded() {
        let mut f = Failures::default();
        let t0 = Instant::now();
        for i in 0..MAX_FAILURES + 10 {
            let mut h = host();
            h.0.port = (i % 5000) as u16;
            f.remember(&format!("i{i}"), Some(h), &err(ImageErrorKind::Broken), t0);
        }
        assert!(f.images.len() <= MAX_FAILURES);
        assert!(f.hosts.len() <= MAX_HOSTS);
    }
}
