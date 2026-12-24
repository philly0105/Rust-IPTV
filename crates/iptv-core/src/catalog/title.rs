//! Title normalization for multi-source VOD matching (`catalog::title_base`).
//!
//! Provider titles carry noise around the real title: language and service
//! prefixes (`EN - `, `|FR| `, `[DE] `, `D+ - `), quality tags (`[4K]`, `FHD`,
//! `1080p`, `HEVC`), and the year (`(2019)`, `- 2019`, `- 2019 [MULTI-SUB]`).
//! `title_base` strips that noise so the same movie from two providers
//! compares equal, and returns the year when one was present. When a shape
//! is ambiguous the words stay in the title: a wrong merge of two titles is
//! worse than a missed one.

use once_cell::sync::Lazy;
use regex::Regex;

/// Two/three-letter codes accepted before a colon (`EN: Title`). A colon after
/// arbitrary capitals is too risky (`CSI: Miami`, `NCIS: Los Angeles`).
const COLON_PREFIX_CODES: &[&str] = &[
    "AL", "AR", "AT", "AU", "BE", "BG", "BR", "CA", "CH", "CN", "CZ", "DE", "DK", "EN", "ES", "EX",
    "FI", "FR", "GR", "HR", "HU", "IE", "IL", "IN", "IR", "IT", "JP", "KR", "KU", "LAT", "MX",
    "NL", "NO", "PK", "PL", "PT", "RO", "RS", "RU", "SE", "SI", "SK", "SQ", "TR", "UA", "UK", "US",
    "VOD", "VOSE", "4K",
];

/// `|EN|`, `[EN]`, `(EN)` style prefix tags (short, no spaces inside).
static BRACKET_PREFIX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"^\s*(?:\|[^|\s]{1,8}\||\[[^\]\s]{1,8}\]|\([A-Za-z]{2,3}\))\s*[-:|]?\s*").unwrap()
});
/// `EN - Title`, `EN-US - Title`, `EN | Title`, `4K-EN - Title`. Service
/// prefixes carry a plus (`D+ - Title`, `DSC+ - Title`, `4K-A+ - Title`):
/// panels name the service a title was taken from that way.
static DASH_PREFIX: Lazy<Regex> = Lazy::new(|| {
    Regex::new(
        r"^\s*((?:[A-Z0-9]{1,3}[A-Z]\+?|[A-Z]\+)(?:[-_](?:[A-Z]{2,4}\+?|[A-Z]\+))?)\s*(?:\s-|\|)\s+",
    )
    .unwrap()
});
/// What may follow a dash prefix without leaving a title behind: years,
/// dashes and bracketed or parenthesized tags (`2026`, `- 2026 [MULTI-SUB]`).
static YEAR_OR_TAGS: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"^(?:\s|[-–]|(?:19|20)\d{2}|\[[^\]]*\]|\([^)]*\))*$").unwrap());
/// A year-shaped number, bare or inside a tag.
static YEAR_NUMBER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?:19|20)\d{2}").unwrap());
/// Dash-prefix parts that name a picture quality. No title is called `4K`,
/// so a token holding one (`4K`, `4K-EN`) is a prefix wherever it stands.
const QUALITY_PREFIX_PARTS: &[&str] = &["4K", "UHD", "FHD", "HD", "SD"];
/// `EN: Title` (code checked against [`COLON_PREFIX_CODES`]).
static COLON_PREFIX: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*([A-Z0-9]{2,4})\s*:\s+").unwrap());
/// `(2019)` or `[2019]` anywhere.
static PAREN_YEAR: Lazy<Regex> =
    Lazy::new(|| Regex::new(r"[\(\[]\s*((?:19|20)\d{2})\s*[\)\]]").unwrap());
/// `Title - 2019` at the end, or followed only by tags (`Title - 2019
/// [MULTI-SUB]`, `Title - 2019 (US)`): the tags are kept for the tag rules
/// below, so a dash year reads like a parenthesized one.
static DASH_YEAR: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"\s[-–]\s*((?:19|20)\d{2})((?:\s*(?:\[[^\]]*\]|\([^)]*\)))*)\s*$").unwrap()
});
/// Any bracketed tag (after the year has been extracted): `[4K]`, `[MULTI-SUB]`.
static BRACKET_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[[^\]]*\]").unwrap());
/// Parenthesized quality/language tags: `(4K)`, `(VOSTFR)`, `(Dual Audio)`.
static PAREN_TAG: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\(\s*(?:4k|uhd|fhd|hd|sd|hdr|hdr10|dv|1080p|720p|2160p|480p|hevc|x26[45]|h\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost|vf|vo|dual(?: audio)?|sub(?:bed|s)?|dubbed|extended|remastered|imax|3d)\s*\)").unwrap()
});
/// Trailing quality tokens, repeated: `Title FHD`, `Title 1080p HEVC`.
static TRAILING_QUALITY: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)[\s._|-]+(?:4k|uhd|fhd|hd|sd|hdr|hdr10|1080p|720p|2160p|480p|hevc|x26[45]|h\.?26[45]|multi(?:[- ]?sub)?|vostfr|vost|dual|imax|3d)\s*$").unwrap()
});
static SPACES: Lazy<Regex> = Lazy::new(|| Regex::new(r"\s+").unwrap());
/// A short bracketed code: `[US]`, `[uk]`.
static CODE_TAG: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[\s*([A-Za-z]{2,3})\s*\]").unwrap());

/// Countries whose tag marks a local version of a show (`The Office [US]`,
/// `The Office [UK]`). English-speaking markets only: other codes (`[DE]`,
/// `[FR]`) mark a dub's language as often as a country.
const COUNTRY_TAGS: &[&str] = &["US", "USA", "UK", "GB", "AU", "AUS", "CA", "NZ", "IE"];

/// Upper bound for a plausible release year (current year + 2).
fn max_year() -> i64 {
    use chrono::Datelike;
    i64::from(chrono::Utc::now().year()) + 2
}

fn plausible_year(s: &str) -> Option<i64> {
    let y: i64 = s.parse().ok()?;
    (1900..=max_year()).contains(&y).then_some(y)
}

/// True for a dash-prefix token that names a picture quality (`4K`,
/// `4K-EN`, `4K-D+`): never a title, so always a prefix.
fn is_quality_token(token: &str) -> bool {
    token
        .split(['-', '_'])
        .any(|part| QUALITY_PREFIX_PARTS.contains(&part))
}

/// True when `rest`, what follows a dash prefix, holds no title of its own:
/// only dashes, tags and at most one year (`2021`, `- 2026 [MULTI-SUB]`,
/// `(2019) (US)`). Then the token before it is the title, whatever it looks
/// like: `ZORB - 2021` is the film "ZORB" from 2021, and so is `IT - 2017`
/// even though `IT` is also a language code. With two years the first is
/// the title (`EN - 1917 (2019)` is the film "1917").
fn only_a_year_follows(rest: &str) -> bool {
    YEAR_OR_TAGS.is_match(rest) && YEAR_NUMBER.find_iter(rest).count() <= 1
}

/// Strips language prefixes, quality tags and the year from a provider title.
/// Returns the cleaned base title and the year when one was found. When
/// stripping would leave nothing, the trimmed original is returned.
pub fn title_base(title: &str) -> (String, Option<i64>) {
    let original = title.trim();
    let mut s = original.to_string();
    let mut year = None;

    // Prefixes may stack: "|EN| 4K - Title".
    for _ in 0..3 {
        let before = s.len();
        if let Some(m) = BRACKET_PREFIX.find(&s) {
            if m.end() < s.len() {
                s = s[m.end()..].to_string();
            }
        }
        if let Some(c) = DASH_PREFIX.captures(&s) {
            let end = c.get(0).map(|m| m.end()).unwrap_or(0);
            let token = c.get(1).map(|m| m.as_str()).unwrap_or_default();
            if end < s.len() && (is_quality_token(token) || !only_a_year_follows(&s[end..])) {
                s = s[end..].to_string();
            }
        }
        if let Some(c) = COLON_PREFIX.captures(&s) {
            let code = c.get(1).map(|m| m.as_str()).unwrap_or_default();
            let end = c.get(0).map(|m| m.end()).unwrap_or(0);
            if COLON_PREFIX_CODES.contains(&code) && end < s.len() {
                s = s[end..].to_string();
            }
        }
        if s.len() == before {
            break;
        }
    }

    if let Some(c) = PAREN_YEAR.captures(&s) {
        if let Some(y) = c.get(1).and_then(|m| plausible_year(m.as_str())) {
            year = Some(y);
            let range = c.get(0).map(|m| m.range()).unwrap_or(0..0);
            s.replace_range(range, " ");
        }
    }
    if year.is_none() {
        if let Some(c) = DASH_YEAR.captures(&s) {
            if let Some(y) = c.get(1).and_then(|m| plausible_year(m.as_str())) {
                year = Some(y);
                let start = c.get(0).map(|m| m.start()).unwrap_or(s.len());
                let tags = c.get(2).map(|m| m.as_str()).unwrap_or_default().to_string();
                s.truncate(start);
                s.push(' ');
                s.push_str(&tags);
            }
        }
    }

    s = BRACKET_TAG.replace_all(&s, " ").into_owned();
    s = PAREN_TAG.replace_all(&s, " ").into_owned();
    loop {
        let next = TRAILING_QUALITY.replace(&s, "").into_owned();
        if next.len() == s.len() || next.trim().is_empty() {
            break;
        }
        s = next;
    }

    let s = SPACES.replace_all(&s, " ");
    let s = s.trim_matches(|c: char| {
        c.is_whitespace() || matches!(c, '-' | '–' | ':' | '|' | '_' | '.' | ',')
    });
    if s.is_empty() {
        (original.to_string(), year)
    } else {
        (s.to_string(), year)
    }
}

/// The country tags of a title that [`title_base`] drops with the other
/// bracketed tags (`The Office [US]` -> `["US"]`), upper-cased, in title
/// order. A tag that starts the title is a language or region prefix and does
/// not count.
pub fn country_tags(title: &str) -> Vec<String> {
    CODE_TAG
        .captures_iter(title.trim())
        .filter(|c| c.get(0).is_some_and(|m| m.start() > 0))
        .filter_map(|c| c.get(1))
        .map(|m| m.as_str().to_ascii_uppercase())
        .filter(|code| COUNTRY_TAGS.contains(&code.as_str()))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{country_tags, title_base};

    fn tb(s: &str) -> (String, Option<i64>) {
        title_base(s)
    }

    #[test]
    fn strips_years_and_tags() {
        assert_eq!(tb("The Matrix (1999)"), ("The Matrix".into(), Some(1999)));
        assert_eq!(
            tb("The Matrix [4K] (1999)"),
            ("The Matrix".into(), Some(1999))
        );
        assert_eq!(tb("The Matrix - 1999"), ("The Matrix".into(), Some(1999)));
        assert_eq!(
            tb("Dune Part Two (2024) [MULTI-SUB] FHD"),
            ("Dune Part Two".into(), Some(2024))
        );
        assert_eq!(tb("Inception 1080p HEVC"), ("Inception".into(), None));
        assert_eq!(tb("Heat (VOSTFR) (1995)"), ("Heat".into(), Some(1995)));
    }

    #[test]
    fn strips_language_prefixes() {
        assert_eq!(
            tb("EN - The Matrix (1999)"),
            ("The Matrix".into(), Some(1999))
        );
        assert_eq!(tb("|EN| The Matrix"), ("The Matrix".into(), None));
        assert_eq!(tb("[FR] Amélie (2001)"), ("Amélie".into(), Some(2001)));
        assert_eq!(tb("EN: Up (2009)"), ("Up".into(), Some(2009)));
        assert_eq!(
            tb("4K-EN - Oppenheimer (2023)"),
            ("Oppenheimer".into(), Some(2023))
        );
    }

    #[test]
    fn keeps_meaningful_titles() {
        assert_eq!(tb("CSI: Miami").0, "CSI: Miami");
        assert_eq!(tb("24: Legacy").0, "24: Legacy");
        assert_eq!(tb("Blade Runner 2049"), ("Blade Runner 2049".into(), None));
        assert_eq!(tb("1917 (2019)"), ("1917".into(), Some(2019)));
        assert_eq!(tb("HD"), ("HD".into(), None));
        assert_eq!(tb("  "), ("".into(), None));
        assert_eq!(tb("Movie (3000)").1, None);
    }

    #[test]
    fn service_prefixes_with_a_plus_are_prefixes() {
        // Panels name the service a title came from: Disney+, Apple TV+,
        // Paramount+, Discovery+, and their 4K lists.
        for prefix in ["D+", "A+", "P+", "DSC+", "4K-D+", "4K-A+"] {
            assert_eq!(
                tb(&format!("{prefix} - Harbor Lights (2026)")),
                ("Harbor Lights".into(), Some(2026)),
                "{prefix}"
            );
        }
        assert_eq!(tb("D+ | Harbor Lights"), ("Harbor Lights".into(), None));
        // A lone letter without a plus stays part of the title.
        assert_eq!(tb("M - Harbor Lights").0, "M - Harbor Lights");
    }

    #[test]
    fn a_token_followed_only_by_a_year_is_the_title() {
        // "EN| 14TH - 2026": the series "14TH", not a "14TH" prefix.
        assert_eq!(tb("EN| 14TH - 2026"), ("14TH".into(), Some(2026)));
        assert_eq!(tb("EN| 14TH (2026)"), ("14TH".into(), Some(2026)));
        assert_eq!(
            tb("EN| 14TH - 2026 [MULTI-SUB]"),
            ("14TH".into(), Some(2026))
        );
        // Still a prefix when a title follows.
        assert_eq!(
            tb("EN| 14TH - Harbor Lights"),
            ("Harbor Lights".into(), None)
        );
        // Language and service codes stay prefixes before a number title
        // that carries its own year.
        assert_eq!(tb("EN - 1917 (2019)"), ("1917".into(), Some(2019)));
        assert_eq!(tb("NF - 2093 (2024)"), ("2093".into(), Some(2024)));
        // A quality is never a title.
        assert_eq!(tb("4K - 1917"), ("1917".into(), None));
        assert_eq!(tb("4K-EN - 2093"), ("2093".into(), None));
    }

    #[test]
    fn a_short_capital_title_before_a_dash_year_is_the_title() {
        // Three films in the "Title - Year" shape stay three titles, not
        // one called "2021".
        for (raw, name) in [
            ("ZORB - 2021", "ZORB"),
            ("QUAX - 2021", "QUAX"),
            ("WELM - 2021", "WELM"),
        ] {
            assert_eq!(tb(raw), (name.into(), Some(2021)), "{raw:?}");
        }
        assert_eq!(tb("ZORB - 2021 [MULTI-SUB]"), ("ZORB".into(), Some(2021)));
        assert_eq!(tb("ZORB (2021)"), ("ZORB".into(), Some(2021)));
        // Whatever the token: a language code before a lone year is a title
        // too, since nothing else would be left to name.
        assert_eq!(tb("EN - 2021"), ("EN".into(), Some(2021)));
        // A prefix still goes when a title follows it.
        assert_eq!(tb("EN - ZORB - 2021"), ("ZORB".into(), Some(2021)));
        assert_eq!(tb("|EN| ZORB - 2021"), ("ZORB".into(), Some(2021)));
    }

    #[test]
    fn a_dash_year_followed_by_tags_is_the_year() {
        assert_eq!(
            tb("Harbor Lights - 2026 [MULTI-SUB]"),
            ("Harbor Lights".into(), Some(2026))
        );
        assert_eq!(
            tb("Harbor Lights - 2026 [4K] (HEVC)"),
            ("Harbor Lights".into(), Some(2026))
        );
        // An origin tag after the year stays, as after a parenthesized year.
        assert_eq!(
            tb("Harbor Lights - 2019 (US)"),
            ("Harbor Lights (US)".into(), Some(2019))
        );
        assert_eq!(
            tb("NF - Harbor Lights (2019) (US)"),
            ("Harbor Lights (US)".into(), Some(2019))
        );
        // Words after the year keep it in the title.
        assert_eq!(
            tb("Harbor Lights - 2026 Edition").0,
            "Harbor Lights - 2026 Edition"
        );
    }

    #[test]
    fn country_tags_are_the_bracketed_countries_after_the_start() {
        assert_eq!(country_tags("The Office [US]"), ["US"]);
        assert_eq!(country_tags("EN - The Office [uk] [4K]"), ["UK"]);
        assert_eq!(country_tags("Shameless [ US ] (2011)"), ["US"]);
        // A prefix, a dub's language and a quality tag are not countries.
        assert!(country_tags("[US] The Office").is_empty());
        assert!(country_tags("Dark [DE]").is_empty());
        assert!(country_tags("Dark [4K]").is_empty());
        assert!(country_tags("The Office (US)").is_empty());
    }
}
