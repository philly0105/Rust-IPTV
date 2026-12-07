//! The M3U parser after the attribute speed-up must give exactly what the
//! parser before it gave: the same entries, header and stats, on generated
//! playlists and on random text. The old parser is a copy kept in
//! `support/m3u_parser_old.rs`.

#[path = "../benches/common/mod.rs"]
mod common;
#[path = "support/m3u_parser_old.rs"]
mod old;

use iptv_core::m3u::parse_str;
use proptest::prelude::*;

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

fn same(text: &str) -> Result<(), TestCaseError> {
    let a = format!("{:?}", old::parse_str(text));
    let b = format!("{:?}", parse_str(text));
    prop_assert_eq!(a, b, "input: {:?}", text);
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2048, ..ProptestConfig::default() })]

    #[test]
    fn generated_playlists(text in playlist()) {
        same(&text)?;
    }

    #[test]
    fn random_text(text in "(#EXTINF:|#EXTM3U|[-=,'\" a-zA-Z0-9:/\n])*") {
        same(&text)?;
    }
}

/// The benchmark's playlist.
#[test]
fn bench_playlist_matches() {
    let bytes = common::m3u_plus(3_000, "user");
    same(std::str::from_utf8(&bytes).unwrap()).unwrap();
}
