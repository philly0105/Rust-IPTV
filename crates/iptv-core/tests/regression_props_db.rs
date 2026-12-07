//! Property test for a fixed database bug: a migration that only adds a
//! table (0031) locked builds that predate it out of the database
//! (ef3a8954).

use proptest::prelude::*;
use rusqlite::Connection;

/// The last migration of the builds before 0031, the first one that only
/// adds a table. Such a build refuses a database whose `schema_migrations`
/// holds a version above its own last one.
const BEFORE_ADDITIONS: i64 = 30;

fn required(conn: &Connection) -> i64 {
    conn.query_row(
        "SELECT COALESCE(MAX(version), 0) FROM schema_migrations",
        [],
        |r| r.get(0),
    )
    .unwrap()
}

fn has_table(conn: &Connection, name: &str) -> bool {
    conn.query_row(
        "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = ?1",
        [name],
        |r| r.get::<_, i64>(0),
    )
    .unwrap()
        > 0
}

/// Boots of this build (`true`) interleaved with a build from between 0031
/// and this fix (`false`), which recorded 0031 in `schema_migrations`. The
/// sequence ends with a boot of this build.
fn check(boots: &[bool]) -> Result<(), TestCaseError> {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("iptv.db");
    for &this_build in boots.iter().chain([true].iter()) {
        let mut conn = Connection::open(&path).unwrap();
        iptv_core::db::migrate(&mut conn).unwrap();
        if !this_build {
            conn.execute(
                "INSERT OR IGNORE INTO schema_migrations(version) VALUES (31)",
                [],
            )
            .unwrap();
        }
    }
    let conn = Connection::open(&path).unwrap();
    prop_assert!(has_table(&conn, "removed_recording_parts"));
    prop_assert!(
        required(&conn) <= BEFORE_ADDITIONS,
        "schema_migrations reads {}, so a build whose last migration is {} refuses the database (boots {:?})",
        required(&conn),
        BEFORE_ADDITIONS,
        boots
    );
    prop_assert_eq!(
        iptv_core::db::schema_version(&conn).unwrap(),
        iptv_core::db::latest_version()
    );
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig {
        cases: 24,
        failure_persistence: None,
        ..ProptestConfig::default()
    })]

    /// However the database got here, once this build has booted every
    /// build from before 0031 still opens it, and the table 0031 adds is
    /// there.
    #[test]
    fn earlier_builds_still_open_a_database_that_gained_a_table(
        boots in proptest::collection::vec(any::<bool>(), 0..4),
    ) {
        check(&boots)?;
    }
}

/// The concrete case from the fix: a fresh database migrated through 0031.
#[test]
fn a_fresh_database_through_0031_opens_in_earlier_builds() {
    check(&[]).unwrap();
}
