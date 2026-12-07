//! Property tests for the recording re-match bug fixed in d6a210b9
//! (recording::scheduler::follow).

use iptv_core::recording::scheduler::{follow, Claim, Follow, REMATCH_WINDOW};
use proptest::prelude::*;
use std::collections::HashSet;

const T0: i64 = 1_800_000_000;

proptest! {
    /// After a guide refresh two stored recordings could both follow the same
    /// airing, which then recorded twice (and the other airing not at all).
    /// No two claims may get one start, and a fixed start is never handed out.
    #[test]
    fn follow_never_gives_one_airing_to_two_recordings(
        claim_starts in prop::collection::vec(0i64..48, 1..6),
        slot_starts in prop::collection::btree_set(0i64..48, 0..8),
        titles in prop::collection::vec(prop::sample::select(vec!["News", "news!", "Film"]), 6),
        slot_titles in prop::collection::vec(prop::sample::select(vec!["News", "Film", "Quiz"]), 8),
        fixed in prop::collection::hash_set(0i64..48, 0..3),
    ) {
        let step = REMATCH_WINDOW / 8;
        let claims: Vec<Claim<'_>> = claim_starts
            .iter()
            .zip(&titles)
            .map(|(s, t)| Claim { start: T0 + s * step, end: T0 + s * step + 1800, title: t })
            .collect();
        let slots: Vec<(i64, i64, &str)> = slot_starts
            .iter()
            .zip(&slot_titles)
            .map(|(s, t)| (T0 + s * step, T0 + s * step + 1800, *t))
            .collect();
        let fixed: HashSet<i64> = fixed.iter().map(|s| T0 + s * step).collect();
        let out = follow(&claims, &slots, &fixed);
        prop_assert_eq!(out.len(), claims.len());
        let mut seen = HashSet::new();
        for f in &out {
            if let Follow::At(s, _) = f {
                prop_assert!(seen.insert(*s), "two claims at {}: {:?}", s, out);
                prop_assert!(!fixed.contains(s), "fixed start handed out: {:?}", out);
            }
        }
    }
}
