//! Property tests for fixed bugs around source removal: a per-source
//! `app_state` write that finishes after its source was removed leaves
//! nothing behind (9a2569cf).

use iptv_core::downloads::mirrors;
use iptv_core::downloads::shared::{
    limit_key, mirror_key, write_record, Fingerprint, LimitRecord, MIN_MIRROR_TOTAL,
};
use iptv_core::model::{
    ConnectionLimitMode, ContentType, CopyRef, ItemRef, M3uOrigin, M3uSourceConfig, RequestHeaders,
};
use iptv_core::sources::store::{self, SourceConfig};
use proptest::prelude::*;
use rusqlite::Connection;

const SOURCES: usize = 4;

fn db_with_sources(alive: &[bool]) -> Connection {
    let mut conn = Connection::open_in_memory().unwrap();
    iptv_core::db::migrate(&mut conn).unwrap();
    for i in 0..alive.len() {
        let id = format!("s{i}");
        let cfg = SourceConfig::M3u(M3uSourceConfig {
            origin: M3uOrigin::Text,
            url: None,
            file_path: None,
            headers: RequestHeaders::default(),
            catchup: None,
        });
        store::insert(&mut conn, &id, &id, false, &cfg, None).unwrap();
    }
    // The removal commits before the late writes below finish.
    for (i, _) in alive.iter().enumerate().filter(|(_, a)| !**a) {
        store::delete(&mut conn, &format!("s{i}")).unwrap();
    }
    conn
}

fn limit_record(limit: i64) -> LimitRecord {
    LimitRecord {
        version: 1,
        limit,
        reported: None,
        mode: ConnectionLimitMode::Refuse,
        probed_at: "2026-01-01T00:00:00Z".into(),
        next_probe_at: "2026-01-08T00:00:00Z".into(),
        history: vec![],
    }
}

fn fingerprint(seed: u8) -> Fingerprint {
    Fingerprint {
        total: MIN_MIRROR_TOTAL,
        validator: None,
        samples: [format!("{seed}a"), format!("{seed}b"), format!("{seed}c")],
        checked_at: "2026-01-01T00:00:00Z".into(),
    }
}

fn movie(source: &str) -> CopyRef {
    CopyRef::new(ItemRef::new(source, ContentType::Movie, "7"), None)
}

/// The `app_state` key a writer stores under for source `id`.
fn key_of(writer: u8, id: &str) -> String {
    match writer {
        0 => limit_key(id),
        1 => format!("m3u_staged:{id}"),
        _ => mirror_key(&movie(id)),
    }
}

fn write(conn: &Connection, writer: u8, id: &str, n: u8) {
    match writer {
        // A download connection probe's learned limit.
        0 => {
            write_record(conn, id, &limit_key(id), &limit_record(i64::from(n) + 2)).unwrap();
        }
        // An import's staged text marker.
        1 => iptv_core::m3u::importer::mark_staged(conn, id).unwrap(),
        // A download storing a mirror fingerprint.
        _ => mirrors::store_fingerprint(conn, &movie(id), &fingerprint(n)).unwrap(),
    }
}

fn has_key(conn: &Connection, key: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM app_state WHERE key = ?1",
        [key],
        |r| r.get::<_, i64>(0),
    )
    .unwrap()
        > 0
}

fn check(alive: &[bool], writes: &[(u8, usize, u8)]) -> Result<(), TestCaseError> {
    let conn = db_with_sources(alive);
    for &(writer, src, n) in writes {
        write(&conn, writer, &format!("s{src}"), n);
    }
    for &(writer, src, _) in writes {
        let key = key_of(writer, &format!("s{src}"));
        prop_assert_eq!(
            has_key(&conn, &key),
            alive[src],
            "{} after {} source s{}",
            key,
            if alive[src] { "a live" } else { "a removed" },
            src
        );
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 64,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// A probe's learned limit, an import's staged marker and a download's
    /// mirror fingerprint are written for a live source and never for one
    /// removed before the write finished.
    #[test]
    fn late_per_source_writes_leave_nothing_for_a_removed_source(
        alive in proptest::collection::vec(any::<bool>(), SOURCES),
        writes in proptest::collection::vec((0u8..3, 0usize..SOURCES, any::<u8>()), 1..12),
    ) {
        check(&alive, &writes)?;
    }
}

/// The concrete cases from the fix: a probe and a mirror fingerprint that
/// finish after the removal leave no row.
#[test]
fn a_probe_and_a_fingerprint_after_removal_leave_no_row() {
    check(
        &[false, true],
        &[(0, 0, 0), (2, 0, 0), (1, 0, 0), (0, 1, 0)],
    )
    .unwrap();
}
