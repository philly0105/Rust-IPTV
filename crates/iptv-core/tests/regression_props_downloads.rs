//! Property tests for fixed bugs in how a download's sidecar is adopted by
//! a run on another copy (`Ranges::adopt`):
//! - a listed copy other than the last authority was refused when the row's
//!   validator (the last authority's) differed from its own (c61f9e2b);
//! - a new authority kept the old authority's and other copies' bytes
//!   marked as checked, though they were compared with another file
//!   (44548b2a).

use iptv_core::downloads::segments::{Ranges, Seg, SegSource};
use iptv_core::model::{ContentType, CopyRef, ItemRef};
use proptest::prelude::*;

fn copy(n: usize) -> CopyRef {
    CopyRef::new(ItemRef::new(format!("s{n}"), ContentType::Movie, "7"), None)
}

/// A consistent sidecar: `sources` (`None` is the row's own copy, listed
/// at most once), segments covering `0..total` in order.
fn ranges(
    own_at: Option<usize>,
    validators: Vec<Option<String>>,
    segs: Vec<(i64, u8, u16, bool)>,
) -> Ranges {
    let sources: Vec<SegSource> = validators
        .into_iter()
        .enumerate()
        .map(|(i, validator)| SegSource {
            copy: (own_at != Some(i)).then(|| copy(i)),
            validator,
        })
        .collect();
    let n = sources.len() as u16;
    let mut at = 0;
    let segments: Vec<Seg> = segs
        .into_iter()
        .map(|(len, fill, src, checked)| {
            let s = Seg {
                start: at,
                end: at + len,
                // `fill` in 0..=4 quarters of the segment written.
                pos: at + len * i64::from(fill) / 4,
                src: src % n,
                checked,
            };
            at += len;
            s
        })
        .collect();
    let mut r = Ranges::new(at, sources[0].clone(), 0);
    r.sources = sources;
    r.segments = segments;
    r
}

fn sidecar() -> impl Strategy<Value = Ranges> {
    (2usize..5)
        .prop_flat_map(|n| {
            (
                proptest::option::of(0..n),
                proptest::collection::vec(proptest::option::of("[a-c]{1,2}"), n),
                proptest::collection::vec(
                    (1i64..1_000, 0u8..=4, any::<u16>(), any::<bool>()),
                    1..7,
                ),
            )
        })
        .prop_map(|(own, validators, segs)| ranges(own, validators, segs))
}

/// Adopting listed copy `k` (not the last authority), with any row
/// validator: the copy becomes the authority with the validator it served
/// under, its bytes stay as they were, and every other written byte needs
/// a comparison with it again.
fn check_listed(r: &Ranges, k: usize, row_validator: Option<&str>) -> Result<(), TestCaseError> {
    let who = r.sources[k].copy.clone();
    let adopted = r.clone().adopt(who.as_ref(), row_validator);
    prop_assert!(
        adopted.is_some(),
        "listed copy {} refused for the row's validator {:?} (its own is {:?})",
        k,
        row_validator,
        r.sources[k].validator
    );
    let a = adopted.unwrap();
    prop_assert!(a.is_consistent());
    prop_assert_eq!(&a.sources[0], &r.sources[k]);
    prop_assert_eq!(&a.sources[k], &r.sources[0]);
    for (before, after) in r.segments.iter().zip(&a.segments) {
        prop_assert_eq!(
            (before.start, before.end, before.pos),
            (after.start, after.end, after.pos)
        );
        if usize::from(before.src) == k {
            prop_assert_eq!(after.src, 0);
            prop_assert_eq!(
                after.checked,
                before.checked,
                "the new authority's own bytes"
            );
        } else {
            let src = if before.src == 0 {
                k as u16
            } else {
                before.src
            };
            prop_assert_eq!(after.src, src);
            if after.pos > after.start {
                prop_assert!(
                    !after.checked,
                    "bytes {}..{} from source {} stay checked under new authority {}",
                    after.start,
                    after.pos,
                    before.src,
                    k
                );
            }
        }
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 512,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// A run on any listed copy other than the last authority adopts the
    /// sidecar whatever the row's validator says.
    #[test]
    fn a_listed_copy_is_adopted_whatever_the_rows_validator(
        r in sidecar(),
        k in 1usize..4,
        row_validator in proptest::option::of("[a-c]{1,2}"),
    ) {
        let k = 1 + (k - 1) % (r.sources.len() - 1);
        // Only the authority-swap part is checked here; the checked flags
        // are the other property's.
        let who = r.sources[k].copy.clone();
        let adopted = r.clone().adopt(who.as_ref(), row_validator.as_deref());
        prop_assert!(
            adopted.is_some(),
            "listed copy {} refused for the row's validator {:?} (its own is {:?})",
            k,
            row_validator,
            r.sources[k].validator
        );
        prop_assert_eq!(&adopted.unwrap().sources[0], &r.sources[k]);
    }

    /// After a listed copy becomes the authority, only the bytes it wrote
    /// itself keep their checked flag.
    #[test]
    fn a_new_authority_compares_every_byte_it_did_not_write(
        r in sidecar(),
        k in 1usize..4,
    ) {
        let k = 1 + (k - 1) % (r.sources.len() - 1);
        let v = r.sources[k].validator.clone();
        check_listed(&r, k, v.as_deref())?;
    }

    /// The last authority itself is adopted only under the validator it
    /// served under.
    #[test]
    fn the_last_authority_is_adopted_only_under_its_validator(
        r in sidecar(),
        row_validator in proptest::option::of("[a-c]{1,2}"),
    ) {
        let who = r.sources[0].copy.clone();
        let adopted = r.clone().adopt(who.as_ref(), row_validator.as_deref());
        if r.sources[0].validator == row_validator {
            prop_assert_eq!(adopted, Some(r));
        } else {
            prop_assert_eq!(adopted, None);
        }
    }
}

/// The concrete cases from the fixes: the row's own copy (A, ETag "e")
/// was the authority, mirror B served under "v-b" and was checked. The
/// queue spreads the row to B with the row's validator "e".
#[test]
fn a_spread_to_a_checked_mirror_keeps_its_validator_and_compares_the_home_bytes() {
    let mut r = ranges(
        Some(0),
        vec![Some("\"e\"".into()), Some("v-b".into())],
        vec![(1_000, 4, 0, true), (1_000, 2, 1, true)],
    );
    r.sources[1].copy = Some(copy(1));
    let spread = r.clone().adopt(Some(&copy(1)), Some("\"e\"")).unwrap();
    assert_eq!(spread.sources[0].validator.as_deref(), Some("v-b"));
    assert!(
        !spread.segments[0].checked,
        "A's bytes were checked against A only"
    );
    assert!(spread.segments[1].checked, "B's own bytes stay checked");
}
