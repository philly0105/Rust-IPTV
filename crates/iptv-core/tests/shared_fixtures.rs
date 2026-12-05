//! The core and the UI each carry a copy of four name rules (a film's base
//! title and year, the English-only verdict, the channel tag strip and the
//! channel quality), so both must give the answers in the shared tables in
//! `fixtures/parity/`; `src/lib/sharedFixtures.test.ts` checks the UI. The
//! scans fail when a list in the core gains an entry the tables have no case
//! for, so a change to one copy cannot go unnoticed by the other.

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

#[derive(Deserialize)]
struct Table<T> {
    cases: Vec<T>,
}

fn cases<T: DeserializeOwned>(json: &str) -> Vec<T> {
    let table: Table<T> = serde_json::from_str(json).expect("a parity fixture is not valid JSON");
    assert!(!table.cases.is_empty(), "a parity fixture has no cases");
    table.cases
}

fn assert_none(what: &str, problems: Vec<String>) {
    assert!(problems.is_empty(), "{what}:\n{}", problems.join("\n"));
}

/// Runs `check` on every case of a table; it describes a case the core gets wrong.
fn parity<T: DeserializeOwned>(file: &str, json: &str, check: impl Fn(T) -> Option<String>) {
    let wrong = cases(json).into_iter().filter_map(check).collect();
    assert_none(
        &format!("the core disagrees with fixtures/parity/{file}"),
        wrong,
    );
}

#[test]
fn title_base_gives_the_shared_base_title_and_year() {
    parity(
        "title-cases.json",
        TITLE_CASES,
        |(title, base, year): (String, String, Option<i64>)| {
            let (got, want) = (title_base(&title), (base, year));
            (got != want).then(|| format!("{title:?}: got {got:?}, want {want:?}"))
        },
    );
}

#[test]
fn is_non_english_gives_the_shared_answer_for_every_tag_and_category() {
    parity(
        "language-cases.json",
        LANGUAGE_CASES,
        |(title, category, want): (String, Option<String>, bool)| {
            let got = is_non_english(&title, category.as_deref());
            (got != want).then(|| format!("{title:?} in {category:?}: got {got}, want {want}"))
        },
    );
}

#[test]
fn strip_country_prefix_strips_the_shared_tags() {
    parity(
        "country-prefix-cases.json",
        COUNTRY_CASES,
        |(name, want): (String, String)| {
            let got = strip_country_prefix(&name);
            (got != want).then(|| format!("{name:?}: got {got:?}, want {want:?}"))
        },
    );
}

#[test]
fn quality_reads_the_shared_quality_from_a_channel_name() {
    parity(
        "quality-cases.json",
        QUALITY_CASES,
        |(name, want): (String, Option<String>)| {
            let got = quality(&name).map(|q| match q {
                Quality::Sd => "sd",
                Quality::Hd => "hd",
                Quality::Fhd => "fhd",
                Quality::Uhd => "uhd",
            });
            (got != want.as_deref()).then(|| format!("{name:?}: got {got:?}, want {want:?}"))
        },
    );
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

/// The quoted strings of [`lines_between`], left of any `=>`.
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

// ---------------------------------------------------------------------------
// Title: colon codes and tag words
// ---------------------------------------------------------------------------

/// Each `COLON_PREFIX_CODES` entry without a `"XX: Film"` case, and each
/// `PAREN_TAG` or `TRAILING_QUALITY` alternative without a `"Film (tag)"` or
/// `"Film tag"` case, in the title rule source `src`.
fn missing_title_cases(src: &str, titles: &[&str]) -> Vec<String> {
    let mut missing = Vec::new();
    for code in quoted_between(src, "const COLON_PREFIX_CODES", "];") {
        if !titles.contains(&format!("{code}: Film").as_str()) {
            missing.push(format!("colon code {code:?}"));
        }
    }
    for (list, shape) in [
        ("static PAREN_TAG", r"^Film \(\s*(?:{})\s*\)$"),
        ("static TRAILING_QUALITY", r"^Film[\s._|-]+(?:{})$"),
    ] {
        for alt in regex_group_after(src, list) {
            let re = Regex::new(&format!("(?i){}", shape.replace("{}", &alt))).unwrap();
            if !titles.iter().any(|t| re.is_match(t)) {
                missing.push(format!("{list} alternative {alt:?}"));
            }
        }
    }
    missing
}

#[test]
fn a_title_rule_with_no_case_is_reported() {
    let src = "const COLON_PREFIX_CODES: &[&str] = &[\r\n    \"EN\", \"LAT\",\r\n];\r\nstatic PAREN_TAG: Lazy<Regex> = Lazy::new(|| {\r\n    Regex::new(r\"(?i)\\(\\s*(?:4k|x26[45]|multi(?:[- ]?sub)?|a\\|b)\\s*\\)\").unwrap()\r\n});\r\nstatic TRAILING_QUALITY: Lazy<Regex> = Lazy::new(|| {\r\n    Regex::new(r\"(?i)[\\s._|-]+(?:hd|dual)\\s*$\").unwrap()\r\n});\r\n";
    let titles = ["EN: Film", "Film ( 4K )", "Film (x265)", "Film.HD"];
    assert_eq!(
        missing_title_cases(src, &titles),
        [
            "colon code \"LAT\"",
            "static PAREN_TAG alternative \"multi(?:[- ]?sub)?\"",
            "static PAREN_TAG alternative \"a\\\\|b\"",
            "static TRAILING_QUALITY alternative \"dual\"",
        ]
    );
}

#[test]
fn the_title_table_covers_every_colon_code_and_tag_word_in_the_core() {
    let src = include_str!("../src/catalog/title.rs");
    let found = (
        quoted_between(src, "const COLON_PREFIX_CODES", "];").len(),
        regex_group_after(src, "static PAREN_TAG").len(),
        regex_group_after(src, "static TRAILING_QUALITY").len(),
    );
    assert!(
        found.0 > 40 && found.1 > 20 && found.2 > 15,
        "the scan of catalog/title.rs lost its lists: {found:?}"
    );
    let table = cases::<(String, String, Option<i64>)>(TITLE_CASES);
    let titles: Vec<&str> = table.iter().map(|(t, _, _)| t.as_str()).collect();
    assert_none(
        "fixtures/parity/title-cases.json has no case for",
        missing_title_cases(src, &titles),
    );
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

/// The codes with no `"XX - Film"` or `"[XX] MOVIES"` case, the non-language
/// prefixes with no `"XX - Film"` case, and the keywords with no `"Film"`
/// case in a `"MOVIES …"` category they match.
fn missing_cases(lists: &LanguageLists, table: &[(String, Option<String>, bool)]) -> Vec<String> {
    let has = |title: &str, category: Option<&str>| {
        table
            .iter()
            .any(|(t, c, _)| t == title && c.as_deref() == category)
    };
    let mut missing = Vec::new();
    for code in &lists.codes {
        if !has(&format!("{code} - Film"), None) {
            missing.push(format!("{code:?} as a title tag"));
        }
        if !has("Film", Some(&format!("[{code}] MOVIES"))) {
            missing.push(format!("{code:?} in a category"));
        }
    }
    for prefix in &lists.not_language {
        if !has(&format!("{prefix} - Film"), None) {
            missing.push(format!("{prefix:?} as a title prefix"));
        }
    }
    for keyword in &lists.keywords {
        let re = Regex::new(&format!("(?i){keyword}")).unwrap();
        let found = table.iter().any(|(t, c, _)| {
            t == "Film"
                && c.as_deref()
                    .is_some_and(|c| c.starts_with("MOVIES ") && re.is_match(c))
        });
        if !found {
            missing.push(format!("keyword {keyword:?}"));
        }
    }
    missing
}

#[test]
fn a_code_or_keyword_with_no_case_in_the_language_table_is_reported() {
    let src = "fn code(upper: &str) -> Option<Lang> {\r\n    Some(match upper {\r\n        \"EN\" | \"ZZ\" => T(\"en\"),\r\n        _ => return None,\r\n    })\r\n}\r\nconst NOT_LANGUAGE: [&str; 2] = [\r\n    \"NF\", \"4K\",\r\n];\r\nstatic CATEGORY_WORDS: Lazy<Vec<(Regex, &'static str)>> = Lazy::new(|| {\r\n    [\r\n        (r\"\\bENGLISH\\b\", \"EN\"),\r\n        (r\"\\bFRAN[CÇ]AIS\\b|\\bQUEBEC\", \"FR\"),\r\n    ]\r\n    .into_iter()\r\n});\r\nfn resolve(code_text: &str, category: Option<&str>) -> Option<Lang> {\r\n    if upper == \"MA\" {\r\n        return Some(T(\"ar-MA\"));\r\n    }\r\n    code(&upper)\r\n}\r\n";
    let case = |t: &str, c: Option<&str>| (t.to_owned(), c.map(str::to_owned), false);
    let table = [
        case("EN - Film", None),
        case("Film", Some("[EN] MOVIES")),
        case("ZZ - Film", None),
        case("MA - Film", None),
        case("Film", Some("[MA] MOVIES")),
        case("4K - Film", None),
        case("Film", Some("MOVIES ENGLISH")),
        case("Film", Some("MOVIES FRANÇAIS")),
        case("Film", Some("VOD - QUEBEC")),
    ];
    assert_eq!(
        missing_cases(&core_language_lists(src), &table),
        [
            "\"ZZ\" in a category",
            "\"NF\" as a title prefix",
            "keyword \"\\\\bQUEBEC\"",
        ]
    );
}

#[test]
fn the_language_table_covers_every_code_prefix_and_keyword_in_the_core() {
    let lists = core_language_lists(include_str!("../src/catalog/language.rs"));
    let found = (
        lists.codes.len(),
        lists.not_language.len(),
        lists.keywords.len(),
    );
    assert!(
        found.0 > 50 && found.1 > 10 && found.2 > 60 && lists.codes.iter().any(|c| c == "MA"),
        "the scan of catalog/language.rs lost its lists: {found:?}"
    );
    assert_none(
        "fixtures/parity/language-cases.json has no case for",
        missing_cases(&lists, &cases(LANGUAGE_CASES)),
    );
}

// ---------------------------------------------------------------------------
// Quality: marker and lead words
// ---------------------------------------------------------------------------

/// The marker words of `quality_of` with no `"ESPN marker"` case and the
/// lead words of `pair_lead` with no `"ESPN lead HD"` case (ASCII case
/// aside), in the matcher source `src`.
fn missing_quality_cases(src: &str, names: &[&str]) -> Vec<String> {
    let has = |want: &str| names.iter().any(|n| n.eq_ignore_ascii_case(want));
    let markers = quoted_between(src, "fn quality_of(", "_ => return None");
    let leads = quoted_between(src, "fn pair_lead(", "_ => None");
    let mut missing = Vec::new();
    for marker in markers {
        if !has(&format!("ESPN {marker}")) {
            missing.push(format!("marker {marker:?}"));
        }
    }
    for lead in leads {
        if !has(&format!("ESPN {lead} HD")) {
            missing.push(format!("lead word {lead:?}"));
        }
    }
    missing
}

#[test]
fn a_quality_word_with_no_case_is_reported() {
    let src = "fn pair_lead(word: &str) -> Option<Quality> {\r\n    match word {\r\n        \"full\" => Some(Quality::Fhd),\r\n        \"ultra\" => Some(Quality::Uhd),\r\n        _ => None,\r\n    }\r\n}\r\nfn quality_of(t: &str) -> Option<Quality> {\r\n    Some(match t {\r\n        \"sd\" | \"720p\" => Quality::Sd,\r\n        \"uhd\" | \"ᴜʜᴅ\" => {\r\n            Quality::Uhd\r\n        }\r\n        _ => return None,\r\n    })\r\n}\r\n";
    let names = ["ESPN SD", "ESPN ᴜʜᴅ", "ESPN uhd", "ESPN Full HD"];
    assert_eq!(
        missing_quality_cases(src, &names),
        ["marker \"720p\"", "lead word \"ultra\""]
    );
}

#[test]
fn the_quality_table_covers_every_marker_and_lead_word_in_the_core() {
    let src = include_str!("../src/live/matcher.rs");
    let found = (
        quoted_between(src, "fn quality_of(", "_ => return None").len(),
        quoted_between(src, "fn pair_lead(", "_ => None").len(),
    );
    assert!(
        found.0 > 20 && found.1 >= 2,
        "the scan of live/matcher.rs lost its words: {found:?}"
    );
    let table = cases::<(String, Option<String>)>(QUALITY_CASES);
    let names: Vec<&str> = table.iter().map(|(n, _)| n.as_str()).collect();
    assert_none(
        "fixtures/parity/quality-cases.json has no case for",
        missing_quality_cases(src, &names),
    );
}
