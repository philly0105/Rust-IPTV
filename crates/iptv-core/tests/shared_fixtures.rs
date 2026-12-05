//! The core and the UI each carry a copy of four name rules: the base title
//! and year of a film, whether the English-only mode hides an item, the
//! country or group tag stripped from a channel name, and the picture quality
//! a channel name gives. Both copies read the same case tables in
//! `fixtures/parity/` (this file for the core, `src/lib/sharedFixtures.test.ts`
//! for the UI), so a change to one copy that the other lacks fails a test.
//!
//! The tables must also hold a case for every entry of the lists the rules
//! are built from: each colon code and tag word of the title rule, each
//! provider code, non-language prefix and category keyword of the language
//! rule, and each marker and lead word of the quality rule. An entry added to
//! the core's lists without a case fails here, and the UI test does the same
//! for the UI's lists.

use iptv_core::catalog::language::is_non_english;
use iptv_core::catalog::title_base;
use iptv_core::live::matcher::{quality, strip_country_prefix, Quality};
use regex::Regex;
use serde::de::DeserializeOwned;
use serde::Deserialize;

const TITLE_CASES: &str = include_str!("../../../fixtures/parity/title-cases.json");
const LANGUAGE_CASES: &str = include_str!("../../../fixtures/parity/language-cases.json");
const COUNTRY_CASES: &str = include_str!("../../../fixtures/parity/country-prefix-cases.json");
const QUALITY_CASES: &str = include_str!("../../../fixtures/parity/quality-cases.json");
const TITLE_SOURCE: &str = include_str!("../src/catalog/title.rs");
const LANGUAGE_SOURCE: &str = include_str!("../src/catalog/language.rs");
const MATCHER_SOURCE: &str = include_str!("../src/live/matcher.rs");

#[derive(Deserialize)]
struct Table<T> {
    cases: Vec<T>,
}

fn cases<T: DeserializeOwned>(json: &str) -> Vec<T> {
    let table: Table<T> = serde_json::from_str(json).expect("a parity fixture is not valid JSON");
    assert!(!table.cases.is_empty(), "a parity fixture has no cases");
    table.cases
}

fn assert_none_wrong(table: &str, wrong: Vec<String>) {
    assert!(
        wrong.is_empty(),
        "the core disagrees with fixtures/parity/{table} on {} case(s):\n{}",
        wrong.len(),
        wrong.join("\n")
    );
}

fn assert_none_missing(table: &str, missing: Vec<String>) {
    assert!(
        missing.is_empty(),
        "fixtures/parity/{table} has no case for:\n{}",
        missing.join("\n")
    );
}

#[test]
fn title_base_gives_the_shared_base_title_and_year() {
    let mut wrong = Vec::new();
    for (title, base, year) in cases::<(String, String, Option<i64>)>(TITLE_CASES) {
        let got = title_base(&title);
        if got != (base.clone(), year) {
            wrong.push(format!("{title:?}: got {got:?}, want {:?}", (base, year)));
        }
    }
    assert_none_wrong("title-cases.json", wrong);
}

#[test]
fn is_non_english_gives_the_shared_answer_for_every_tag_and_category() {
    let mut wrong = Vec::new();
    for (title, category, hidden) in cases::<(String, Option<String>, bool)>(LANGUAGE_CASES) {
        let got = is_non_english(&title, category.as_deref());
        if got != hidden {
            wrong.push(format!(
                "{title:?} in {category:?}: got {got}, want {hidden}"
            ));
        }
    }
    assert_none_wrong("language-cases.json", wrong);
}

#[test]
fn strip_country_prefix_strips_the_shared_tags() {
    let mut wrong = Vec::new();
    for (name, want) in cases::<(String, String)>(COUNTRY_CASES) {
        let got = strip_country_prefix(&name);
        if got != want {
            wrong.push(format!("{name:?}: got {got:?}, want {want:?}"));
        }
    }
    assert_none_wrong("country-prefix-cases.json", wrong);
}

fn label(q: Quality) -> &'static str {
    match q {
        Quality::Sd => "sd",
        Quality::Hd => "hd",
        Quality::Fhd => "fhd",
        Quality::Uhd => "uhd",
    }
}

#[test]
fn quality_reads_the_shared_quality_from_a_channel_name() {
    let mut wrong = Vec::new();
    for (name, want) in cases::<(String, Option<String>)>(QUALITY_CASES) {
        let got = quality(&name).map(label);
        if got != want.as_deref() {
            wrong.push(format!("{name:?}: got {got:?}, want {want:?}"));
        }
    }
    assert_none_wrong("quality-cases.json", wrong);
}

#[test]
fn the_quality_table_keeps_its_8k_exclusive_cases() {
    // "8K EXCLUSIVE" is a provider's brand, so it gives no quality on its
    // own, but a real quality elsewhere in the name still counts. Both halves
    // must stay in the shared table.
    let all = cases::<(String, Option<String>)>(QUALITY_CASES);
    let exclusive: Vec<_> = all
        .iter()
        .filter(|(name, _)| name.to_ascii_uppercase().contains("8K EXCLUSIVE"))
        .collect();
    assert!(exclusive.iter().any(|(_, q)| q.is_none()));
    assert!(exclusive.iter().any(|(_, q)| q.is_some()));
}

// ---------------------------------------------------------------------------
// Reading the core's lists from its source
// ---------------------------------------------------------------------------

/// The lines of `src` after the first line holding `start`, up to the next
/// line holding `end`.
fn lines_between<'a>(src: &'a str, start: &str, end: &str) -> Vec<&'a str> {
    src.lines()
        .skip_while(|l| !l.contains(start))
        .skip(1)
        .take_while(|l| !l.contains(end))
        .collect()
}

/// The quoted strings in `src` between the first line holding `start` and the
/// next line holding `end`, taking only the text before `=>` on each line.
fn quoted_between(src: &str, start: &str, end: &str) -> Vec<String> {
    let mut out = Vec::new();
    for line in lines_between(src, start, end) {
        let left = line.split("=>").next().unwrap_or("");
        out.extend(left.split('"').skip(1).step_by(2).map(str::to_owned));
    }
    out
}

/// The text of `line` after `open`, up to the next `close`.
fn between<'a>(line: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let rest = &line[line.find(open)? + open.len()..];
    Some(&rest[..rest.find(close)?])
}

/// The regex `s` split at its top-level `|`, up to a `)` that closes a group
/// opened before `s`.
fn alternatives(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let (mut depth, mut in_class) = (0usize, false);
    let mut chars = s.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            cur.push(c);
            cur.extend(chars.next());
            continue;
        }
        if in_class {
            in_class = c != ']';
        } else if c == '[' {
            in_class = true;
        } else if c == '(' {
            depth += 1;
        } else if c == ')' {
            if depth == 0 {
                break;
            }
            depth -= 1;
        } else if c == '|' && depth == 0 {
            out.push(std::mem::take(&mut cur));
            continue;
        }
        cur.push(c);
    }
    out.push(cur);
    out
}

/// The alternatives of the first `(?:…)` group of the `Regex::new(r"…")` on
/// or after the line holding `name`.
fn regex_group_after(src: &str, name: &str) -> Vec<String> {
    let pattern = src
        .lines()
        .skip_while(|l| !l.contains(name))
        .find_map(|l| between(l, "Regex::new(r\"", "\")"))
        .unwrap_or("");
    pattern
        .find("(?:")
        .map(|i| alternatives(&pattern[i + 3..]))
        .unwrap_or_default()
}

/// Entries the tables may leave out, each with the reason. Empty: every
/// entry of every scanned list has a case.
const NOT_IN_TABLE: &[(&str, &str)] = &[];

fn allowed(entry: &str) -> bool {
    NOT_IN_TABLE.iter().any(|(e, _)| *e == entry)
}

// ---------------------------------------------------------------------------
// Title: colon codes and tag words
// ---------------------------------------------------------------------------

struct TitleLists {
    colon_codes: Vec<String>,
    paren_tags: Vec<String>,
    trailing_tags: Vec<String>,
}

/// `COLON_PREFIX_CODES` and the alternatives of `PAREN_TAG` and
/// `TRAILING_QUALITY` in the core's title rule.
fn core_title_lists(src: &str) -> TitleLists {
    TitleLists {
        colon_codes: quoted_between(src, "const COLON_PREFIX_CODES", "];"),
        paren_tags: regex_group_after(src, "static PAREN_TAG"),
        trailing_tags: regex_group_after(src, "static TRAILING_QUALITY"),
    }
}

/// The colon codes with no `"XX: Film"` case, and the tag alternatives with
/// no `"Film (tag)"` or `"Film tag"` case.
fn missing_title_cases(lists: &TitleLists, titles: &[&str]) -> Vec<String> {
    let mut missing = Vec::new();
    for code in lists.colon_codes.iter().filter(|c| !allowed(c)) {
        if !titles.contains(&format!("{code}: Film").as_str()) {
            missing.push(format!("colon code {code:?} (\"{code}: Film\")"));
        }
    }
    let mut need = |list: &str, alt: &str, pattern: String, shape: &str| {
        let re = Regex::new(&pattern).unwrap_or_else(|e| panic!("{list} alternative {alt:?}: {e}"));
        if !allowed(alt) && !titles.iter().any(|t| re.is_match(t)) {
            missing.push(format!("{list} alternative {alt:?} ({shape})"));
        }
    };
    for alt in &lists.paren_tags {
        let pattern = format!(r"(?i)^Film \(\s*(?:{alt})\s*\)$");
        need("PAREN_TAG", alt, pattern, "\"Film (…)\"");
    }
    for alt in &lists.trailing_tags {
        let pattern = format!(r"(?i)^Film[\s._|-]+(?:{alt})$");
        need("TRAILING_QUALITY", alt, pattern, "\"Film …\"");
    }
    missing
}

#[test]
fn the_title_scan_reads_the_colon_codes_and_every_tag_alternative() {
    let src = "const COLON_PREFIX_CODES: &[&str] = &[\r\n    \"EN\", \"LAT\",\r\n];\r\nstatic PAREN_TAG: Lazy<Regex> = Lazy::new(|| {\r\n    Regex::new(r\"(?i)\\(\\s*(?:4k|x26[45]|multi(?:[- ]?sub)?|a\\|b)\\s*\\)\").unwrap()\r\n});\r\nstatic TRAILING_QUALITY: Lazy<Regex> = Lazy::new(|| {\r\n    Regex::new(r\"(?i)[\\s._|-]+(?:hd|dual)\\s*$\").unwrap()\r\n});\r\n";
    let lists = core_title_lists(src);
    assert_eq!(lists.colon_codes, ["EN", "LAT"]);
    assert_eq!(
        lists.paren_tags,
        ["4k", "x26[45]", "multi(?:[- ]?sub)?", "a\\|b"]
    );
    assert_eq!(lists.trailing_tags, ["hd", "dual"]);
}

#[test]
fn a_title_rule_with_no_case_is_reported() {
    let lists = TitleLists {
        colon_codes: vec!["EN".into(), "LAT".into()],
        paren_tags: vec!["4k".into(), "x26[45]".into()],
        trailing_tags: vec!["hd".into(), "dual".into()],
    };
    let titles = ["EN: Film", "Film ( 4K )", "Film x265", "Film.HD"];
    assert_eq!(
        missing_title_cases(&lists, &titles),
        [
            "colon code \"LAT\" (\"LAT: Film\")",
            "PAREN_TAG alternative \"x26[45]\" (\"Film (…)\")",
            "TRAILING_QUALITY alternative \"dual\" (\"Film …\")",
        ]
    );
}

#[test]
fn the_title_table_covers_every_colon_code_and_tag_word_in_the_core() {
    let lists = core_title_lists(TITLE_SOURCE);
    assert!(
        lists.colon_codes.len() > 40 && lists.colon_codes.iter().any(|c| c == "EN"),
        "the scan of catalog/title.rs found {} colon codes; did COLON_PREFIX_CODES move?",
        lists.colon_codes.len()
    );
    assert!(
        lists.paren_tags.len() > 20 && lists.paren_tags.iter().any(|a| a == "4k"),
        "the scan of catalog/title.rs found {} PAREN_TAG words; did PAREN_TAG move?",
        lists.paren_tags.len()
    );
    assert!(
        lists.trailing_tags.len() > 15 && lists.trailing_tags.iter().any(|a| a == "4k"),
        "the scan of catalog/title.rs found {} TRAILING_QUALITY words; did it move?",
        lists.trailing_tags.len()
    );
    let table = cases::<(String, String, Option<i64>)>(TITLE_CASES);
    let titles: Vec<&str> = table.iter().map(|(t, _, _)| t.as_str()).collect();
    assert_none_missing("title-cases.json", missing_title_cases(&lists, &titles));
}

// ---------------------------------------------------------------------------
// Language: codes, non-language prefixes and category keywords
// ---------------------------------------------------------------------------

struct LanguageLists {
    codes: Vec<String>,
    not_language: Vec<String>,
    keywords: Vec<String>,
}

/// Every provider code in the core's `code` table and in `resolve`'s special
/// cases (`upper == "MA"`), every prefix in `NOT_LANGUAGE`, and every
/// alternative of every `CATEGORY_WORDS` pattern.
fn core_language_lists(src: &str) -> LanguageLists {
    let mut codes = quoted_between(src, "fn code(", "_ => return None");
    for line in lines_between(src, "fn resolve(", "code(&upper)") {
        codes.extend(
            line.split("upper == \"")
                .skip(1)
                .filter_map(|s| s.split('"').next())
                .map(str::to_owned),
        );
    }
    let keywords = lines_between(src, "static CATEGORY_WORDS", ".into_iter()")
        .into_iter()
        .filter_map(|l| between(l, "(r\"", "\", \""))
        .flat_map(alternatives)
        .collect();
    LanguageLists {
        codes,
        not_language: quoted_between(src, "const NOT_LANGUAGE", "];"),
        keywords,
    }
}

/// The codes with no title-tag case and no category-bracket case, the
/// non-language prefixes with no title-tag case, and the keywords with no
/// `"Film"` case in a `"MOVIES …"` category they match.
fn missing_cases(lists: &LanguageLists, table: &[(String, Option<String>, bool)]) -> Vec<String> {
    let has = |title: &str, category: Option<&str>| {
        table
            .iter()
            .any(|(t, c, _)| t == title && c.as_deref() == category)
    };
    let mut missing = Vec::new();
    for code in lists.codes.iter().filter(|c| !allowed(c)) {
        if !has(&format!("{code} - Film"), None) {
            missing.push(format!("{code:?} as a title tag (\"{code} - Film\")"));
        }
        if !has("Film", Some(&format!("[{code}] MOVIES"))) {
            missing.push(format!("{code:?} in a category (\"[{code}] MOVIES\")"));
        }
    }
    for prefix in lists.not_language.iter().filter(|c| !allowed(c)) {
        if !has(&format!("{prefix} - Film"), None) {
            missing.push(format!(
                "{prefix:?} as a title prefix (\"{prefix} - Film\")"
            ));
        }
    }
    for keyword in lists.keywords.iter().filter(|k| !allowed(k)) {
        let re = Regex::new(&format!("(?i){keyword}"))
            .unwrap_or_else(|e| panic!("keyword {keyword:?}: {e}"));
        let found = table.iter().any(|(t, c, _)| {
            t == "Film"
                && c.as_deref()
                    .is_some_and(|c| c.starts_with("MOVIES ") && re.is_match(c))
        });
        if !found {
            missing.push(format!(
                "keyword {keyword:?} in a category (\"Film\" in \"MOVIES …\")"
            ));
        }
    }
    missing
}

#[test]
fn the_code_scan_reads_every_code_prefix_and_keyword_alternative() {
    let src = "fn code(upper: &str) -> Option<Lang> {\r\n    Some(match upper {\r\n        \"EN\" | \"ENG\" => T(\"en\"),\r\n        \"ZZ\" => G(Group),\r\n        _ => return None,\r\n    })\r\n}\r\nconst NOT_LANGUAGE: [&str; 2] = [\r\n    \"NF\", \"4K\",\r\n];\r\nstatic CATEGORY_WORDS: Lazy<Vec<(Regex, &'static str)>> = Lazy::new(|| {\r\n    [\r\n        (r\"\\bENGLISH\\b\", \"EN\"),\r\n        (r\"\\bFRAN[CÇ]AIS\\b|\\bQUEBEC\", \"FR\"),\r\n    ]\r\n    .into_iter()\r\n});\r\nfn resolve(code_text: &str, category: Option<&str>) -> Option<Lang> {\r\n    let upper = code_text.to_ascii_uppercase();\r\n    if upper == \"MA\" {\r\n        let india = category.is_some_and(|c| c.contains(\"INDIA\"));\r\n        return Some(T(if india { \"ml\" } else { \"ar-MA\" }));\r\n    }\r\n    code(&upper)\r\n}\r\n";
    let lists = core_language_lists(src);
    assert_eq!(lists.codes, ["EN", "ENG", "ZZ", "MA"]);
    assert_eq!(lists.not_language, ["NF", "4K"]);
    assert_eq!(
        lists.keywords,
        ["\\bENGLISH\\b", "\\bFRAN[CÇ]AIS\\b", "\\bQUEBEC"]
    );
}

#[test]
fn a_code_or_keyword_with_no_case_in_the_language_table_is_reported() {
    let table = vec![
        ("EN - Film".to_owned(), None, false),
        ("Film".to_owned(), Some("[EN] MOVIES".to_owned()), false),
        ("ZZ - Film".to_owned(), None, true),
        ("Film".to_owned(), Some("MOVIES ENGLISH".to_owned()), false),
        ("Film".to_owned(), Some("VOD - QUEBEC".to_owned()), true),
    ];
    let lists = LanguageLists {
        codes: vec!["EN".to_owned(), "ZZ".to_owned()],
        not_language: vec!["NF".to_owned()],
        keywords: vec!["\\bENGLISH\\b".to_owned(), "\\bQUEBEC\\b".to_owned()],
    };
    assert_eq!(
        missing_cases(&lists, &table),
        [
            "\"ZZ\" in a category (\"[ZZ] MOVIES\")",
            "\"NF\" as a title prefix (\"NF - Film\")",
            "keyword \"\\\\bQUEBEC\\\\b\" in a category (\"Film\" in \"MOVIES …\")",
        ]
    );
}

#[test]
fn the_language_table_covers_every_code_prefix_and_keyword_in_the_core() {
    let lists = core_language_lists(LANGUAGE_SOURCE);
    assert!(
        lists.codes.len() > 50 && lists.codes.iter().any(|c| c == "EN"),
        "the scan of catalog/language.rs found {} codes; did `fn code` move?",
        lists.codes.len()
    );
    assert!(
        lists.not_language.len() > 10 && lists.not_language.iter().any(|c| c == "NF"),
        "the scan of catalog/language.rs found {} non-language prefixes; did NOT_LANGUAGE move?",
        lists.not_language.len()
    );
    assert!(
        lists.keywords.len() > 60 && lists.keywords.iter().any(|k| k == "\\bENGLISH\\b"),
        "the scan of catalog/language.rs found {} category keywords; did CATEGORY_WORDS move?",
        lists.keywords.len()
    );
    assert_none_missing(
        "language-cases.json",
        missing_cases(&lists, &cases(LANGUAGE_CASES)),
    );
}

// ---------------------------------------------------------------------------
// Quality: marker and lead words
// ---------------------------------------------------------------------------

/// The marker words of the core's `quality_of` and the lead words of its
/// `pair_lead` ("full", "ultra").
fn core_quality_words(src: &str) -> (Vec<String>, Vec<String>) {
    (
        quoted_between(src, "fn quality_of(", "_ => return None"),
        quoted_between(src, "fn pair_lead(", "_ => None"),
    )
}

/// The markers with no `"ESPN marker"` case and the lead words with no
/// `"ESPN lead HD"` case (ASCII case aside).
fn missing_quality_cases(markers: &[String], leads: &[String], names: &[&str]) -> Vec<String> {
    let has = |want: &str| names.iter().any(|n| n.eq_ignore_ascii_case(want));
    let mut missing = Vec::new();
    for marker in markers.iter().filter(|m| !allowed(m)) {
        if !has(&format!("ESPN {marker}")) {
            missing.push(format!("marker {marker:?} (\"ESPN {marker}\")"));
        }
    }
    for lead in leads.iter().filter(|l| !allowed(l)) {
        if !has(&format!("ESPN {lead} HD")) {
            missing.push(format!("lead word {lead:?} (\"ESPN {lead} HD\")"));
        }
    }
    missing
}

#[test]
fn the_quality_scan_reads_every_marker_and_lead_word() {
    let src = "fn pair_lead(word: &str) -> Option<Quality> {\r\n    match word {\r\n        \"full\" => Some(Quality::Fhd),\r\n        _ => None,\r\n    }\r\n}\r\nfn quality_of(t: &str) -> Option<Quality> {\r\n    Some(match t {\r\n        \"sd\" | \"lq\" => Quality::Sd,\r\n        \"uhd\" | \"ᴜʜᴅ\" => {\r\n            Quality::Uhd\r\n        }\r\n        _ => return None,\r\n    })\r\n}\r\n";
    let (markers, leads) = core_quality_words(src);
    assert_eq!(markers, ["sd", "lq", "uhd", "ᴜʜᴅ"]);
    assert_eq!(leads, ["full"]);
}

#[test]
fn a_quality_word_with_no_case_is_reported() {
    let markers = ["lq".to_owned(), "720p".to_owned(), "ᴜʜᴅ".to_owned()];
    let leads = ["full".to_owned(), "ultra".to_owned()];
    let names = ["ESPN LQ", "ESPN ᴜʜᴅ", "ESPN Full HD"];
    assert_eq!(
        missing_quality_cases(&markers, &leads, &names),
        [
            "marker \"720p\" (\"ESPN 720p\")",
            "lead word \"ultra\" (\"ESPN ultra HD\")",
        ]
    );
}

#[test]
fn the_quality_table_covers_every_marker_and_lead_word_in_the_core() {
    let (markers, leads) = core_quality_words(MATCHER_SOURCE);
    assert!(
        markers.len() > 20 && markers.iter().any(|m| m == "hd"),
        "the scan of live/matcher.rs found {} quality markers; did quality_of move?",
        markers.len()
    );
    assert!(
        !leads.is_empty() && leads.iter().any(|l| l == "full"),
        "the scan of live/matcher.rs found {} lead words; did pair_lead move?",
        leads.len()
    );
    let table = cases::<(String, Option<String>)>(QUALITY_CASES);
    let names: Vec<&str> = table.iter().map(|(n, _)| n.as_str()).collect();
    assert_none_missing(
        "quality-cases.json",
        missing_quality_cases(&markers, &leads, &names),
    );
}
