//! Property tests for the name validation bugs fixed in d6a210b9 (channel
//! renames and custom list names).

use iptv_core::channeledit::normalize_name;
use iptv_core::lists::clean_name;
use proptest::prelude::*;

/// Characters that show nothing on their own.
const INVISIBLE: &[char] = &[
    ' ',
    '\u{00A0}',
    '\u{00AD}',
    '\u{034F}',
    '\u{115F}',
    '\u{180E}',
    '\u{200B}',
    '\u{200C}',
    '\u{200D}',
    '\u{200E}',
    '\u{200F}',
    '\u{202E}',
    '\u{2060}',
    '\u{2800}',
    '\u{3000}',
    '\u{3164}',
    '\u{FE0F}',
    '\u{FEFF}',
    '\u{FFA0}',
    '\u{E0041}',
];

fn invisible_name() -> impl Strategy<Value = String> {
    prop::collection::vec(prop::sample::select(INVISIBLE.to_vec()), 1..8)
        .prop_map(|cs| cs.into_iter().collect())
}

fn visible_name() -> impl Strategy<Value = String> {
    "[A-Za-zÄéЖ中0-9][A-Za-zÄéЖ中0-9 ]{0,20}"
}

proptest! {
    /// A channel rename or list name made only of zero-width or other
    /// invisible characters was accepted, leaving a blank label.
    #[test]
    fn names_of_only_invisible_characters_are_refused(name in invisible_name()) {
        prop_assert!(normalize_name(Some(&name)).is_err(), "{:?}", name);
        prop_assert!(clean_name(&name).is_err(), "{:?}", name);
    }

    /// U+2028 / U+2029 inside a name broke the one-line label.
    #[test]
    fn names_with_a_line_separator_are_refused(
        name in visible_name(),
        at in any::<prop::sample::Index>(),
        sep in prop::sample::select(vec!['\u{2028}', '\u{2029}']),
    ) {
        let chars: Vec<char> = name.chars().collect();
        let i = at.index(chars.len() + 1).max(1).min(chars.len());
        let bad: String = chars[..i].iter().chain([&sep]).chain(chars[i..].iter()).collect();
        let bad = format!("{bad}x");
        prop_assert!(normalize_name(Some(&bad)).is_err(), "{:?}", bad);
        prop_assert!(clean_name(&bad).is_err(), "{:?}", bad);
    }

    /// Visible names keep their invisible joiners inside.
    #[test]
    fn visible_names_with_joiners_are_kept(
        name in visible_name(),
        joiner in prop::sample::select(vec!['\u{200D}', '\u{FE0F}', '\u{200B}']),
    ) {
        let name = format!("{}{joiner}x", name.trim());
        prop_assert_eq!(normalize_name(Some(&name)).unwrap(), Some(name.clone()));
        prop_assert_eq!(clean_name(&name).unwrap(), name);
    }
}

/// The concrete cases from the fix.
#[test]
fn name_regression_seeds() {
    assert!(normalize_name(Some("\u{200B}")).is_err());
    assert!(clean_name("\u{200F}\u{200B}").is_err());
    assert!(clean_name("News\u{2028}Sport").is_err());
}
