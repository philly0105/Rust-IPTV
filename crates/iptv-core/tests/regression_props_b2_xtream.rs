//! Property tests for Xtream bugs fixed in 439dd268 (release-date years) and
//! ad3742f3 (password handling).

use iptv_core::model::{RequestHeaders, XtreamSourceConfig};
use iptv_core::sources::validate_xtream;
use iptv_core::xtream::meta::year_from_date;
use proptest::prelude::*;

/// Text without ASCII digits, mixing ASCII with two-, three- and four-byte
/// characters (Arabic, CJK, emoji-range).
fn no_digits() -> impl Strategy<Value = String> {
    "[a-zA-Z /.,ج٢éЖ年月\u{1F4C5}]{0,8}"
}

proptest! {
    /// 439dd268: a release date with a multi-byte character before the year
    /// panicked (the 4-byte window was sliced from the `str`), which skipped
    /// the whole series catalog.
    #[test]
    fn year_from_date_never_panics_on_non_ascii_dates(
        prefix in no_digits(),
        year in 1900i64..=2100,
        suffix in no_digits(),
    ) {
        let date = format!("{prefix}{year}{suffix}");
        prop_assert_eq!(year_from_date(Some(&date)), Some(year), "{}", date);
    }

    /// 439dd268: any string at all, digits or not, must not panic.
    #[test]
    fn year_from_date_accepts_any_text(s in "\\PC{0,24}") {
        let _ = year_from_date(Some(&s));
    }

    /// ad3742f3: the password was trimmed, so a provider password with a
    /// leading or trailing space never authenticated.
    #[test]
    fn validate_xtream_keeps_the_password_as_typed(
        lead in prop::sample::select(vec!["", " ", "  ", "\t"]),
        core in "[A-Za-z0-9!@#]{1,12}",
        trail in prop::sample::select(vec!["", " ", "  ", "\t"]),
    ) {
        let password = format!("{lead}{core}{trail}");
        let cfg = XtreamSourceConfig {
            server_url: "http://h.example:8080/player_api.php".into(),
            username: " user ".into(),
            password: password.clone(),
            headers: RequestHeaders::default(),
        };
        let out = validate_xtream(cfg).expect("valid config");
        prop_assert_eq!(out.password, password);
        prop_assert_eq!(out.username, "user");
    }
}

/// The concrete cases from the fixes.
#[test]
fn xtream_regression_seeds() {
    assert_eq!(year_from_date(Some("جمعة 2019")), Some(2019));
    assert_eq!(year_from_date(Some("ج")), None);
    let out = validate_xtream(XtreamSourceConfig {
        server_url: "http://h.example".into(),
        username: "u".into(),
        password: " p ".into(),
        headers: RequestHeaders::default(),
    })
    .unwrap();
    assert_eq!(out.password, " p ");
}
