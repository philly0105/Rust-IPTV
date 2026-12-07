//! Property tests for fixed bugs in `mirrors::record_mismatch` between two
//! non-authority sides (`against_authority = false`):
//! - an Equivalent verdict for the pair stayed, so a row was spread to that
//!   copy again (8dd99c85);
//! - the mirror's other Identical and Equivalent verdicts stayed while its
//!   fingerprint went, and a match stands while the fingerprint is unknown,
//!   so the copy kept being used (568fda52).

#[path = "m3u_support.rs"]
mod support;

use iptv_core::downloads::mirrors;
use iptv_core::downloads::shared::{
    mirror_key, read_record, write_record, Fingerprint, MirrorRecord, Verdict, VerdictEntry,
    MIN_MIRROR_TOTAL,
};
use iptv_core::model::{ContentType, CopyRef, ItemRef};
use iptv_core::AppState;
use proptest::prelude::*;
use std::collections::BTreeMap;
use std::sync::Arc;

fn block_on<F: std::future::Future>(f: F) -> F::Output {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
        .block_on(f)
}

fn movie(i: usize) -> CopyRef {
    CopyRef::new(ItemRef::new(format!("m{i}"), ContentType::Movie, "7"), None)
}

fn now() -> String {
    chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

fn fingerprint() -> Fingerprint {
    Fingerprint {
        total: MIN_MIRROR_TOTAL,
        validator: None,
        samples: ["a".into(), "b".into(), "c".into()],
        checked_at: now(),
    }
}

fn verdict(v: u8) -> Verdict {
    match v % 4 {
        0 => Verdict::Identical,
        1 => Verdict::Equivalent,
        2 => Verdict::Differs,
        _ => Verdict::Unavailable,
    }
}

/// The verdict each copy's record holds on each other copy, by index.
type Verdicts = BTreeMap<(usize, usize), Verdict>;

/// `n` sources with one movie copy each, every copy with the same cached
/// fingerprint, and `pairs` recorded under both copies' records.
async fn seed(state: &Arc<AppState>, n: usize, pairs: &Verdicts) {
    for i in 0..n {
        support::bare_source(state, &format!("m{i}")).await;
    }
    let mut records: Vec<MirrorRecord> = (0..n)
        .map(|i| MirrorRecord {
            version: 1,
            copy: movie(i),
            fingerprint: Some(fingerprint()),
            verdicts: Vec::new(),
        })
        .collect();
    for (&(i, j), &v) in pairs {
        records[i].verdicts.push(VerdictEntry {
            copy: movie(j),
            verdict: v,
            total: Some(MIN_MIRROR_TOTAL),
            validator: None,
            checked_at: now(),
        });
    }
    state
        .db_write(move |c| {
            for rec in &records {
                write_record(c, rec.copy.source_id(), &mirror_key(&rec.copy), rec)?;
            }
            Ok(())
        })
        .await
        .unwrap();
}

async fn verdicts(state: &Arc<AppState>, n: usize) -> Verdicts {
    state
        .db_call(move |c| {
            let mut out = Verdicts::new();
            for i in 0..n {
                let rec: Option<MirrorRecord> = read_record(c, &mirror_key(&movie(i)))?;
                for e in rec.map(|r| r.verdicts).unwrap_or_default() {
                    let j: usize = e.copy.source_id()[1..].parse().unwrap();
                    out.insert((i, j), e.verdict);
                }
            }
            Ok(out)
        })
        .await
        .unwrap()
}

async fn cached_identical(state: &Arc<AppState>, i: usize) -> Vec<CopyRef> {
    state
        .db_call(move |c| mirrors::cached_identical(c, &movie(i)))
        .await
        .unwrap()
}

fn is_match(v: Verdict) -> bool {
    matches!(v, Verdict::Identical | Verdict::Equivalent)
}

/// Copies 0 (the item) and 1 (the mirror) disagree at a junction neither
/// of them is the authority of.
async fn case(n: usize, pairs: Verdicts) -> Result<(), TestCaseError> {
    let support::Env {
        dir: _dir, state, ..
    } = support::env().await;
    seed(&state, n, &pairs).await;
    mirrors::record_mismatch(&state, &movie(0), &movie(1), false).await;
    let after = verdicts(&state, n).await;
    let pair_was_equivalent = [(0, 1), (1, 0)]
        .iter()
        .any(|k| pairs.get(k) == Some(&Verdict::Equivalent));
    for (&(i, j), &v) in &after {
        let mirror_side = i == 1 || j == 1;
        if (i, j) == (0, 1) || (i, j) == (1, 0) {
            prop_assert!(!is_match(v), "the pair keeps {:?} under copy {}", v, i);
        } else if mirror_side {
            // 568fda52: a match compared with the fingerprint that went.
            prop_assert!(
                !is_match(v),
                "copy {}'s record keeps {:?} on copy {} after the mirror's fingerprint went",
                i,
                v,
                j
            );
        } else {
            prop_assert_eq!(Some(&v), pairs.get(&(i, j)), "an unrelated pair changed");
        }
    }
    // Nothing else is lost: non-match verdicts stay, unrelated pairs stay
    // (an Equivalent pair's Differs replaces both of its sides).
    for (&(i, j), &v) in &pairs {
        let pair = (i, j) == (0, 1) || (i, j) == (1, 0);
        let replaced = pair && pair_was_equivalent;
        if (!is_match(v) && !replaced) || (i != 1 && j != 1) {
            prop_assert_eq!(after.get(&(i, j)), Some(&v), "verdict {}->{} lost", i, j);
        }
    }
    // 8dd99c85: an Equivalent pair becomes Differs under both records.
    if pair_was_equivalent {
        prop_assert_eq!(after.get(&(0, 1)), Some(&Verdict::Differs));
        prop_assert_eq!(after.get(&(1, 0)), Some(&Verdict::Differs));
    }
    for i in 0..n {
        let found = cached_identical(&state, i).await;
        prop_assert!(
            !found.contains(&movie(1)),
            "copy {} still finds the mirror identical: {:?}",
            i,
            found
        );
    }
    Ok(())
}

fn pairs(n: usize) -> impl Strategy<Value = Verdicts> {
    proptest::collection::vec(((0..n), (0..n), any::<u8>(), any::<bool>()), 0..12).prop_map(|raw| {
        let mut out = Verdicts::new();
        for (i, j, v, both) in raw {
            if i == j {
                continue;
            }
            let v = verdict(v);
            out.insert((i, j), v);
            // A match is recorded on both sides (`verify::note`); another
            // verdict may be on one side only, and a later one replaces
            // that side of an earlier match (`verify::note_busy`).
            if both || is_match(v) {
                out.insert((j, i), v);
            }
        }
        out
    })
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 48,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// After a junction mismatch between two non-authority copies, no
    /// record keeps a match with the mirror, an Equivalent pair becomes
    /// Differs, and every other verdict stays.
    #[test]
    fn a_junction_mismatch_leaves_no_match_standing_for_the_mirror(
        (n, pairs) in (3usize..6).prop_flat_map(|n| (Just(n), pairs(n))),
    ) {
        block_on(case(n, pairs))?;
    }
}

/// The concrete cases from the fixes: the item and the mirror were
/// Equivalent (8dd99c85), and the mirror was also Identical with a third
/// copy (568fda52).
#[test]
fn an_equivalent_pair_becomes_differs_and_the_mirrors_other_match_goes() {
    let pairs = Verdicts::from([
        ((0, 1), Verdict::Equivalent),
        ((1, 0), Verdict::Equivalent),
        ((1, 2), Verdict::Identical),
        ((2, 1), Verdict::Identical),
    ]);
    block_on(case(3, pairs)).unwrap();
}

/// Found by the property at HEAD: the mirror and copy 2 matched, then the
/// mirror found copy 2's source busy, which replaced its side of the match
/// with Unavailable. Copy 2's side still named the mirror Identical, and
/// with the mirror's fingerprint gone that match stood.
#[test]
fn a_match_left_on_the_other_side_only_goes_too() {
    let pairs = Verdicts::from([((1, 2), Verdict::Unavailable), ((2, 1), Verdict::Identical)]);
    block_on(case(3, pairs)).unwrap();
}
