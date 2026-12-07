//! Golden test of the M3U parser: the entries, header and stats it gives
//! for a fixed corpus (the benchmark playlist, then generated playlists and
//! random text from a fixed seed) must match `golden/m3u_parse.txt`, one
//! hash of the output per case.
//!
//! The golden file was written while a copy of the parser before the
//! 2026-12 attribute speed-up was checked to give the same output on every
//! case (and on randomly seeded inputs). Regenerate it with `BLESS_GOLDEN=1`
//! only when a change of output is intended.

#[path = "../benches/common/mod.rs"]
mod common;

use iptv_core::m3u::parse_str;
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::TestRunner;
use sha2::{Digest, Sha256};

/// Attribute keys in the cases and spellings playlists use, plus unknown,
/// long and odd ones.
const KEYS: &[&str] = &[
    "tvg-id",
    "TVG-ID",
    "tvg-name",
    "Tvg-Name",
    "tvg-logo",
    "logo",
    "tvg-chno",
    "channel-number",
    "tvg-num",
    "tvg-shift",
    "group-title",
    "GROUP-TITLE",
    "radio",
    "catchup",
    "catchup-type",
    "catchup-days",
    "timeshift",
    "catchup-source",
    "user-agent",
    "http-user-agent",
    "referrer",
    "referer",
    "http-referrer",
    "http-referer",
    "origin",
    "http-origin",
    "x-unknown",
    "averyveryverylongattributekeyname",
    "tvg-idx",
    "tvg-\u{e9}",
    "",
    "\"q\"",
    "a'b'c",
];

const VALUES: &[&str] = &[
    "",
    " ",
    "x",
    " News, UK ",
    "A, B",
    "7",
    " 12 ",
    "7.9",
    "NaN",
    "inf",
    "1e20",
    "-3",
    "true",
    "TRUE",
    "1",
    "0",
    "http://logo.example/a.png",
    "Mozilla/5.0",
    "caf\u{e9}",
    "a=b",
    "'",
    "\"",
];

fn attr() -> impl Strategy<Value = String> {
    (
        proptest::sample::select(KEYS),
        proptest::sample::select(VALUES),
        0u8..4,
        proptest::sample::select(&["", " "][..]),
    )
        .prop_map(|(k, v, quote, sp)| match quote {
            0 => format!("{k}{sp}=\"{v}\""),
            1 => format!("{k}='{v}'"),
            2 => format!("{k}={}", v.replace([' ', ','], "")),
            _ => k.to_string(),
        })
}

fn extinf() -> impl Strategy<Value = String> {
    (
        proptest::sample::select(&["#EXTINF:", "#extinf:", "#ExtInf:"][..]),
        proptest::sample::select(&["-1", "0", "-1.000", "12.5", "", "+3", "1e400", "--"][..]),
        proptest::collection::vec(attr(), 0..8),
        proptest::sample::select(&[",Name", ", Name  ", ",", "", ",A, B", ",  ", ",N\u{e9}"][..]),
    )
        .prop_map(|(tag, dur, attrs, name)| {
            let sep = if attrs.is_empty() { "" } else { " " };
            format!("{tag}{dur}{sep}{}{name}", attrs.join(" "))
        })
}

fn line() -> impl Strategy<Value = String> {
    prop_oneof![
        6 => extinf(),
        5 => proptest::sample::select(
            &[
                "http://h.example/live/u/p/1.ts",
                "http://h.example/movie/u/p/2.mkv|User-Agent=VLC&Referer=http%3A%2F%2Fr",
                "  http://h.example/a/b/  ",
                "http://h.example/x.m3u8?token=1#frag",
                "rtmp://h.example/live",
                "junk line",
                "",
                "#EXTGRP:Sports",
                "#EXTVLCOPT:http-user-agent=Kodi",
                "#EXTVLCOPT:http-referrer=http://r.example/",
                "#KODIPROP:inputstream=adaptive",
                "#EXTM3U url-tvg=\"http://e.example/a.xml,http://e.example/b.xml\" tvg-shift=2",
                "#EXTM3U x-tvg-url=http://e.example/c.xml",
                "#EXTM3U",
                "\u{feff}#EXTM3U",
                "# comment",
            ][..]
        )
        .prop_map(str::to_string),
        1 => "[ -~]{0,60}",
    ]
}

fn playlist() -> impl Strategy<Value = String> {
    (
        proptest::collection::vec(line(), 0..40),
        proptest::sample::select(&["\n", "\r\n", "\r"][..]),
    )
        .prop_map(|(lines, eol)| lines.join(eol))
}

fn run(text: &str) -> String {
    format!("{:?}", parse_str(text))
}

/// The benchmark playlist, then generated playlists and random text from a
/// fixed seed.
fn corpus() -> Vec<String> {
    let bench = common::m3u_plus(3_000, "user");
    let mut cases = vec![String::from_utf8(bench).unwrap()];
    let mut runner = TestRunner::deterministic();
    for _ in 0..800 {
        cases.push(playlist().new_tree(&mut runner).unwrap().current());
    }
    let random = "(#EXTINF:|#EXTM3U|[-=,'\" a-zA-Z0-9:/\n])*";
    for _ in 0..200 {
        cases.push(random.new_tree(&mut runner).unwrap().current());
    }
    cases
}

fn digest(text: &str) -> String {
    Sha256::digest(text.as_bytes())[..12]
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// The golden lines (`index hash`), written instead of checked when
/// `BLESS_GOLDEN` is set; the index of the first case that differs.
fn check_golden(name: &str, lines: &[String]) -> Option<usize> {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("tests/golden")
        .join(name);
    if std::env::var_os("BLESS_GOLDEN").is_some() {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, lines.join("\n") + "\n").unwrap();
        return None;
    }
    let golden = std::fs::read_to_string(&path).unwrap();
    let golden: Vec<&str> = golden.lines().collect();
    assert_eq!(
        golden.len(),
        lines.len(),
        "corpus size changed; see the module docs"
    );
    golden.iter().zip(lines).position(|(want, got)| want != got)
}

#[test]
fn parse_output_matches_golden() {
    let cases = corpus();
    let lines: Vec<String> = cases
        .iter()
        .enumerate()
        .map(|(i, text)| format!("{i} {}", digest(&run(text))))
        .collect();
    if let Some(i) = check_golden("m3u_parse.txt", &lines) {
        panic!(
            "case {i} differs: {:?}\noutput: {}",
            cases[i],
            run(&cases[i])
        );
    }
}
