//! Property tests for XMLTV time-zone bugs fixed in 01d52158
//! (epg::xmltv::parse_xmltv_date).

use iptv_core::epg::xmltv::parse_xmltv_date;
use proptest::prelude::*;

const H: i64 = 3600;

/// Zone names with their offsets east of UTC, as the fix documents them.
const ZONES: &[(&str, i64)] = &[
    ("UTC", 0),
    ("GMT", 0),
    ("CET", H),
    ("BST", H),
    ("CEST", 2 * H),
    ("EET", 2 * H),
    ("MSK", 3 * H),
    ("IST", 5 * H + 1800),
    ("JST", 9 * H),
    ("AEST", 10 * H),
    ("EST", -5 * H),
    ("EDT", -4 * H),
    ("CST", -6 * H),
    ("PST", -8 * H),
    ("PDT", -7 * H),
];

/// A valid `YYYYMMDDHHmmss` stamp.
fn stamp() -> impl Strategy<Value = String> {
    (
        1990u32..2040,
        1u32..=12,
        1u32..=28,
        0u32..24,
        0u32..60,
        0u32..60,
    )
        .prop_map(|(y, mo, d, h, mi, s)| format!("{y:04}{mo:02}{d:02}{h:02}{mi:02}{s:02}"))
}

fn utc(stamp: &str) -> i64 {
    parse_xmltv_date(&format!("{stamp} +0000")).expect("valid stamp")
}

proptest! {
    /// 01d52158: a zone abbreviation (`EST`, `CET`) alone, or after a number
    /// (`+0100 CET`, `+0530 (IST)`), made the programme invalid, so the
    /// guide dropped it.
    #[test]
    fn xmltv_zone_names_set_the_offset(
        stamp in stamp(),
        zone in prop::sample::select(ZONES.to_vec()),
        lower in any::<bool>(),
        form in 0u8..3,
    ) {
        let (name, off) = zone;
        let name = if lower { name.to_ascii_lowercase() } else { name.to_string() };
        let sign = if off < 0 { '-' } else { '+' };
        let num = format!("{sign}{:02}{:02}", off.abs() / H, off.abs() % H / 60);
        let text = match form {
            0 => format!("{stamp} {name}"),
            1 => format!("{stamp} {num} {name}"),
            _ => format!("{stamp} {num} ({name})"),
        };
        prop_assert_eq!(parse_xmltv_date(&text), Some(utc(&stamp) - off), "{}", text);
    }

    /// 01d52158: numeric offsets written with a lowercase `utc`/`gmt` prefix
    /// or a one-digit hour (`+1`, `-5:30`) were refused.
    #[test]
    fn xmltv_numeric_offsets_in_any_spelling(
        stamp in stamp(),
        neg in any::<bool>(),
        hh in 0i64..=9,
        mm in prop::sample::select(vec![0i64, 30, 45]),
        prefix in prop::sample::select(vec!["", "utc", "UTC", "gmt", "Gmt", "utc "]),
        colon in any::<bool>(),
    ) {
        let sign = if neg { '-' } else { '+' };
        let num = match (mm, colon) {
            (0, false) => format!("{sign}{hh}"),
            (_, true) => format!("{sign}{hh}:{mm:02}"),
            (_, false) => format!("{sign}0{hh}{mm:02}"),
        };
        let text = format!("{stamp} {prefix}{num}");
        let off = (if neg { -1 } else { 1 }) * (hh * H + mm * 60);
        prop_assert_eq!(parse_xmltv_date(&text), Some(utc(&stamp) - off), "{}", text);
    }
}

/// The concrete cases from the fix.
#[test]
fn xmltv_zone_regression_seeds() {
    let base = parse_xmltv_date("20240101120000 +0000").unwrap();
    assert_eq!(parse_xmltv_date("20240101120000 EST"), Some(base + 5 * H));
    assert_eq!(parse_xmltv_date("20240101120000 +0100 CET"), Some(base - H));
    assert_eq!(parse_xmltv_date("20240101120000 utc+0100"), Some(base - H));
    assert_eq!(parse_xmltv_date("20240101120000 +1"), Some(base - H));
}
