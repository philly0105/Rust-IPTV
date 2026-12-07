//! Property tests for invariants the data-ingest code assumes but never
//! checks at runtime: what every M3U entry, catalog row, XMLTV programme and
//! provider URL looks like after hostile input went through the public
//! parsers. The `fuzz_*` tests prove these parsers do not panic; these prove
//! the shape and meaning of what comes out.
//!
//! `PROPTEST_CASES=<n>` raises the case count of every property for a longer
//! local run (the defaults keep `cargo test` quick).

use chrono::{Datelike, NaiveDate};
use iptv_core::catalog::ItemRow;
use iptv_core::epg::xmltv::{parse, parse_xmltv_date, Window, XmltvItem, XmltvProgramme};
use iptv_core::m3u::importer::RowBuilder;
use iptv_core::m3u::parser::{
    decode_playlist_text, parse_str, M3uEntry, M3uHeader, M3uReader, ParseStats, MAX_EPG_URLS,
    MAX_HEADER_ATTRS,
};
use iptv_core::m3u::series::stored_episodes;
use iptv_core::model::ContentType;
use iptv_core::stalker::protocol::{build_request_url, normalize_mac};
use iptv_core::xtream::meta::server_offset_seconds;
use iptv_core::xtream::url::{episode_url, live_url, movie_url};
use proptest::prelude::*;
use proptest::test_runner::Config;
use std::collections::{HashMap, HashSet};
use std::io::{BufReader, Write};

/// `default` cases, or `PROPTEST_CASES` when set.
fn config(default: u32) -> Config {
    let cases = std::env::var("PROPTEST_CASES")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(default);
    Config {
        cases,
        failure_persistence: None,
        ..Config::default()
    }
}

// ---------------------------------------------------------------- M3U input

/// Text without line breaks, any Unicode (controls included).
fn line_text(max: usize) -> impl Strategy<Value = String> {
    proptest::collection::vec(
        any::<char>().prop_map(|c| if c == '\n' || c == '\r' { ' ' } else { c }),
        0..max,
    )
    .prop_map(|v| v.into_iter().collect())
}

fn attr() -> impl Strategy<Value = String> {
    let key = prop::sample::select(vec![
        "tvg-id",
        "tvg-name",
        "tvg-logo",
        "tvg-chno",
        "tvg-shift",
        "group-title",
        "radio",
        "catchup",
        "catchup-days",
        "catchup-source",
        "user-agent",
        "url-tvg",
        "x-tvg-url",
        "TVG-ID",
        "",
    ]);
    let value = prop_oneof![
        line_text(10),
        prop::sample::select(vec![
            "1",
            "-1",
            "NaN",
            "inf",
            "1e400",
            "9223372036854775807",
            "true",
            "News, UK",
            "http://e/g.xml,http://e/h.xml",
            "S01E02",
            "",
        ])
        .prop_map(str::to_string),
    ];
    let quote = prop::sample::select(vec!["\"", "'", ""]);
    (key, value, quote).prop_map(|(k, v, q)| format!(" {k}={q}{v}{q}"))
}

fn name() -> impl Strategy<Value = String> {
    prop_oneof![
        2 => prop::sample::select(vec![
            "Dark S01E01", "Dark S01E02", "Dark - S1E2 - Lies", "EN - Dark (2017) S02E01",
            "1x02 Pilot", "Show Season 1 Episode 3", "BBC One", "BBC One", "Movie (2019)", "",
            "  ", "İstanbul S01E01", "a,b",
        ])
        .prop_map(str::to_string),
        1 => line_text(16),
    ]
}

fn url_line() -> impl Strategy<Value = String> {
    let base = prop::sample::select(vec![
        "http://h/live/u/p/1.ts",
        "http://h/live/u/p/1.ts",
        "http://h/movie/u/p/2.mkv",
        "http://h/series/u/p/3.mp4",
        "https://h/a/b/",
        "http://h/x.mp4?token=1",
        "rtmp://h/x",
        "HTTP://H/Y.AVI",
        "http://h/%E2%82%AC.ts",
        "http://h/a:b",
    ]);
    let tail = prop_oneof![
        3 => Just(String::new()),
        1 => line_text(8),
        1 => Just("|User-Agent=VLC&Referer=http%3A%2F%2Fr%2F".to_string()),
        1 => Just("|".to_string()),
    ];
    (base, tail).prop_map(|(b, t)| format!("{b}{t}"))
}

/// One playlist line as bytes (invalid UTF-8 included).
fn m3u_line() -> impl Strategy<Value = Vec<u8>> {
    let extinf = (
        prop::sample::select(vec![
            "#EXTINF:",
            "#extinf:",
            "#EXTINF:-1",
            "#EXTINF:0 ",
            "#EXTINF:-1.000",
            "#EXTINF:1e999",
        ]),
        proptest::collection::vec(attr(), 0..4),
        name(),
        any::<bool>(),
    )
        .prop_map(|(head, attrs, name, comma)| {
            let comma = if comma { "," } else { "" };
            format!("{head}{}{comma}{name}", attrs.concat()).into_bytes()
        });
    prop_oneof![
        1 => proptest::collection::vec(attr(), 0..4).prop_map(|a| format!("#EXTM3U{}", a.concat()).into_bytes()),
        5 => extinf,
        5 => url_line().prop_map(String::into_bytes),
        1 => line_text(12).prop_map(|v| format!("#EXTGRP:{v}").into_bytes()),
        1 => line_text(12).prop_map(|v| format!("#EXTVLCOPT:http-referrer={v}").into_bytes()),
        1 => line_text(12).prop_map(|v| format!("#KODIPROP:k={v}").into_bytes()),
        1 => line_text(12).prop_map(String::into_bytes),
        1 => proptest::collection::vec(any::<u8>(), 0..12),
        1 => Just(b"\xEF\xBB\xBF#EXTM3U".to_vec()),
        1 => Just(b"Caf\xE9 \x80\x9F \xF0\x9F".to_vec()),
    ]
}

/// A whole playlist body (UTF-8-ish bytes, before any outer encoding).
fn m3u_body() -> impl Strategy<Value = Vec<u8>> {
    let end = prop::sample::select(vec!["\n", "\r\n", "\r", "\n\n", "\r\r\n"]);
    (
        proptest::collection::vec((m3u_line(), end), 0..24),
        any::<bool>(),
    )
        .prop_map(|(lines, last)| {
            let mut out = Vec::new();
            let n = lines.len();
            for (i, (line, end)) in lines.into_iter().enumerate() {
                out.extend_from_slice(&line);
                if i + 1 < n || last {
                    out.extend_from_slice(end.as_bytes());
                }
            }
            out
        })
}

#[derive(Debug, Clone, Copy)]
enum Wrap {
    Plain,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Utf16LeNoBom,
}

fn utf16(text: &str, le: bool, bom: bool) -> Vec<u8> {
    let mut out = Vec::new();
    if bom {
        out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
    }
    for u in text.encode_utf16() {
        out.extend_from_slice(&if le { u.to_le_bytes() } else { u.to_be_bytes() });
    }
    out
}

fn wrap(body: &[u8], how: Wrap) -> Vec<u8> {
    match how {
        Wrap::Plain => body.to_vec(),
        Wrap::Utf8Bom => [b"\xEF\xBB\xBF".as_slice(), body].concat(),
        Wrap::Utf16Le => utf16(&String::from_utf8_lossy(body), true, true),
        Wrap::Utf16Be => utf16(&String::from_utf8_lossy(body), false, true),
        // BOM-less UTF-16 is only recognised when it starts with `#`.
        Wrap::Utf16LeNoBom => utf16(&format!("#{}", String::from_utf8_lossy(body)), true, false),
    }
}

fn m3u_input() -> impl Strategy<Value = Vec<u8>> {
    let how = prop::sample::select(vec![
        Wrap::Plain,
        Wrap::Plain,
        Wrap::Plain,
        Wrap::Utf8Bom,
        Wrap::Utf16Le,
        Wrap::Utf16Be,
        Wrap::Utf16LeNoBom,
    ]);
    prop_oneof![
        9 => (m3u_body(), how).prop_map(|(b, how)| wrap(&b, how)),
        1 => proptest::collection::vec(any::<u8>(), 0..256),
    ]
}

fn read_all(bytes: &[u8], cap: usize) -> (Vec<M3uEntry>, M3uHeader, ParseStats, bool) {
    let mut r = M3uReader::new(BufReader::with_capacity(cap, bytes));
    let entries: Vec<M3uEntry> = r.by_ref().collect();
    let io_error = r.take_io_error().is_some();
    (entries, r.header().clone(), r.stats(), io_error)
}

fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
    gz.write_all(bytes).unwrap();
    gz.finish().unwrap()
}

/// Every documented property of entries, header and counters.
fn check_m3u(entries: &[M3uEntry], header: &M3uHeader, stats: &ParseStats) {
    assert_eq!(stats.entries, entries.len() as u64, "stats.entries");
    let mut last_line = 0;
    for e in entries {
        // parser.rs:49 "never empty"; finalize_name trims.
        assert!(!e.name.is_empty(), "empty name: {e:?}");
        assert_eq!(e.name, e.name.trim(), "untrimmed name");
        // set_url: the URL is cut at the first `|` and trimmed; it is a
        // single line.
        assert!(!e.url.is_empty(), "empty url");
        assert_eq!(e.url, e.url.trim(), "untrimmed url");
        assert!(!e.url.contains(['|', '\n', '\r']), "url {:?}", e.url);
        assert!(!e.name.contains(['\n', '\r']), "name {:?}", e.name);
        assert!(e.duration.is_none_or(f64::is_finite));
        assert!(e.catchup_days.is_none_or(|d| d > 0));
        // 1-based, in file order, never past the lines read.
        assert!(e.line > last_line, "line {} after {last_line}", e.line);
        assert!(e.line <= stats.lines, "line {} of {}", e.line, stats.lines);
        last_line = e.line;
    }
    assert!(header.epg_urls.len() <= MAX_EPG_URLS);
    assert!(header.attrs.len() <= MAX_HEADER_ATTRS);
    let urls: HashSet<_> = header.epg_urls.iter().collect();
    assert_eq!(urls.len(), header.epg_urls.len(), "duplicate EPG url");
    for u in &header.epg_urls {
        let l = u.to_ascii_lowercase();
        assert!(
            l.starts_with("http://") || l.starts_with("https://") || l.starts_with("file://"),
            "{u}"
        );
    }
    let keys: HashSet<_> = header.attrs.iter().map(|(k, _)| k).collect();
    assert_eq!(keys.len(), header.attrs.len(), "duplicate header key");
    for (k, _) in &header.attrs {
        assert!(!k.is_empty() && *k == k.to_ascii_lowercase(), "key {k:?}");
    }
}

proptest! {
    #![proptest_config(config(4_000))]

    /// Entries, header and counters keep their documented shape for any
    /// input, and `stats.bytes` counts every input byte.
    #[test]
    fn m3u_reader_output_invariants(bytes in m3u_input(), cap in 1usize..64) {
        let (entries, header, stats, io_error) = read_all(&bytes, cap);
        check_m3u(&entries, &header, &stats);
        if !bytes.starts_with(&[0x1F, 0x8B]) {
            prop_assert!(!io_error);
            prop_assert_eq!(stats.bytes, bytes.len() as u64);
        }
    }

    /// A gzip playlist parses exactly like its decompressed bytes, and
    /// `stats.bytes` counts the decompressed bytes.
    #[test]
    fn m3u_gzip_is_transparent(body in m3u_body(), cap in 1usize..64) {
        prop_assume!(!body.starts_with(&[0x1F, 0x8B]));
        let plain = read_all(&body, 1 << 16);
        let packed = read_all(&gzip(&body), cap);
        prop_assert_eq!(&packed.0, &plain.0);
        prop_assert_eq!(&packed.1, &plain.1);
        prop_assert!(!packed.3);
        prop_assert_eq!(packed.2.bytes, body.len() as u64);
    }

    /// `decode_playlist_text` is "decoded the way M3uReader decodes it"
    /// (importer.rs `read_text_lossy`: the stored raw text must match the
    /// imported catalog), so parsing its text gives the reader's entries.
    ///
    /// Except for decoded text that itself starts with `#` and U+0000: the
    /// reader takes that for BOM-less UTF-16 again (on purpose: pasted text
    /// read from a UTF-16 file as UTF-8 looks like that). Minimal case: the
    /// UTF-16LE bytes of `"#\0\nhttp://h/1.ts"`, one entry from the reader
    /// and none from its decoded text.
    #[test]
    fn m3u_stored_text_parses_like_the_reader(bytes in m3u_input()) {
        let (entries, header, _, _) = read_all(&bytes, 1 << 16);
        let text = decode_playlist_text(bytes.clone());
        prop_assume!(!text.starts_with("#\0") && !text.starts_with("\0#"));
        let (from_text, text_header, _) = parse_str(&text);
        prop_assert_eq!(from_text, entries);
        prop_assert_eq!(text_header, header);
    }

    /// Catalog rows of one playlist: `(content_type, item_id)` is the
    /// primary key, so it is unique; every row's category is declared for
    /// its type; category ids are unique per type with positions 0..n; the
    /// episodes of each series row have unique non-empty ids.
    #[test]
    fn m3u_rows_have_unique_ids_and_declared_categories(body in m3u_body()) {
        let (entries, _, _, _) = read_all(&body, 1 << 16);
        let mut b = RowBuilder::new("src");
        let mut rows: Vec<ItemRow> = entries.into_iter().filter_map(|e| b.push(e)).collect();
        let (series, _) = b.take_series();
        rows.extend(series);
        let mut keys = HashSet::new();
        for r in &rows {
            prop_assert!(keys.insert((r.content_type, r.item_id.clone())), "duplicate id {:?} {}", r.content_type, r.item_id);
        }
        let cats: HashMap<ContentType, Vec<_>> = b.categories().into_iter().collect();
        for (ct, list) in &cats {
            let ids: HashSet<_> = list.iter().map(|c| &c.category_id).collect();
            prop_assert_eq!(ids.len(), list.len(), "duplicate category of {:?}", ct);
            for (i, c) in list.iter().enumerate() {
                prop_assert_eq!(c.position, i as i64);
            }
        }
        for r in &rows {
            let declared = cats
                .get(&r.content_type)
                .is_some_and(|l| l.iter().any(|c| c.category_id == r.category_id));
            prop_assert!(declared, "row {} of {:?} has undeclared category", r.item_id, r.content_type);
            if r.content_type == ContentType::Series {
                let eps = stored_episodes(&r.extra);
                prop_assert!(!eps.is_empty());
                let ids: HashSet<_> = eps.iter().map(|e| e.id.as_str()).collect();
                prop_assert_eq!(ids.len(), eps.len(), "duplicate episode id");
                prop_assert!(!ids.contains(""));
            }
        }
    }
}

// ---------------------------------------------------------------- XMLTV

/// Days in a month, from chrono (the oracle for the parser's own table).
fn month_days(y: i32, m: u32) -> u32 {
    let next = if m == 12 {
        NaiveDate::from_ymd_opt(y + 1, 1, 1)
    } else {
        NaiveDate::from_ymd_opt(y, m + 1, 1)
    };
    next.unwrap().pred_opt().unwrap().day()
}

fn xmltv_date() -> impl Strategy<Value = (String, i64)> {
    let date = (0i32..=9998, 1u32..=12, 0u32..31).prop_map(|(y, m, d)| {
        let d = d % month_days(y, m) + 1;
        (y, m, d)
    });
    let time = (0u32..=24, 0u32..60, 0u32..=60);
    let precision = prop::sample::select(vec![8usize, 10, 12, 14]);
    let offset = (any::<bool>(), 0i64..=18, 0i64..60, 0u8..7);
    let pad = prop::sample::select(vec!["", " ", "  "]);
    (date, time, precision, offset, pad, any::<bool>()).prop_map(
        |((y, m, d), (h, mi, s), digits, (neg, oh, om, form), pad, frac)| {
            let full = format!("{y:04}{m:02}{d:02}{h:02}{mi:02}{s:02}");
            let mut text = full[..digits].to_string();
            let (h, mi, s) = match digits {
                8 => (0, 0, 0),
                10 => (h, 0, 0),
                12 => (h, mi, 0),
                _ => (h, mi, s),
            };
            if digits == 14 && frac {
                text.push_str(".000");
            }
            let sign = if neg { '-' } else { '+' };
            let (text_off, secs) = match form {
                0 => (format!("{sign}{oh:02}{om:02}"), oh * 3600 + om * 60),
                1 => (format!("{sign}{oh:02}:{om:02}"), oh * 3600 + om * 60),
                2 => (format!("{sign}{oh:02}"), oh * 3600),
                3 => ("Z".to_string(), 0),
                4 => ("UTC".to_string(), 0),
                5 => (String::new(), 0),
                _ => (format!("{sign}{oh:02}{om:02} CET"), oh * 3600 + om * 60),
            };
            let offset = if neg && (form <= 2 || form == 6) {
                -secs
            } else {
                secs
            };
            text.push_str(pad);
            text.push_str(&text_off);
            // The oracle: chrono's calendar, with the parser's documented
            // rules (hour 24 is the next midnight, second 60 reads as 59).
            let midnight = NaiveDate::from_ymd_opt(y, m, d)
                .unwrap()
                .and_hms_opt(0, 0, 0)
                .unwrap()
                .and_utc()
                .timestamp();
            let local = midnight + i64::from(h) * 3600 + i64::from(mi) * 60 + i64::from(s.min(59));
            (text, local - offset)
        },
    )
}

/// One element of a generated XMLTV feed.
#[derive(Debug, Clone)]
enum Node {
    Channel {
        id: String,
        name: String,
    },
    /// `start`/`stop` in half hours from a base instant.
    Programme {
        channel: String,
        start: i64,
        stop: Option<i64>,
        title: String,
    },
}

/// Ids from a small set (so channels repeat), padded or blank.
fn xml_id() -> impl Strategy<Value = String> {
    prop::sample::select(vec!["a", "b", "c", " a ", "é.tv", "x&y", "", "  "])
        .prop_map(str::to_string)
}

/// Text with markup characters, entities-to-be, whitespace runs and any
/// printable Unicode; sometimes longer than the 512-char title cap.
fn xml_text() -> impl Strategy<Value = String> {
    let piece = prop_oneof![
        3 => proptest::collection::vec(any::<char>().prop_map(|c| if c.is_control() { '~' } else { c }), 0..8)
            .prop_map(|v| v.into_iter().collect::<String>()),
        2 => prop::sample::select(vec!["&", "<", ">", "\"", "'", "&amp;", "]]>", "  ", "\t", "\n", "\r\n", " ", "\u{a0}", "&#x41;"])
            .prop_map(str::to_string),
    ];
    prop_oneof![
        8 => proptest::collection::vec(piece, 0..10).prop_map(|v| v.concat()),
        1 => "[a-zé ]{500,600}",
    ]
}

fn xml_node() -> impl Strategy<Value = Node> {
    prop_oneof![
        1 => (xml_id(), xml_text()).prop_map(|(id, name)| Node::Channel { id, name }),
        4 => (xml_id(), 0i64..24, proptest::option::of(-2i64..6), xml_text()).prop_map(
            |(channel, start, len, title)| Node::Programme {
                channel,
                start,
                stop: len.map(|l| start + l),
                title,
            }
        ),
    ]
}

fn esc(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

const BASE: i64 = 1_767_225_600; // 2026-01-01T00:00:00Z

fn stamp(half_hours: i64) -> String {
    chrono::DateTime::from_timestamp(BASE + half_hours * 1800, 0)
        .unwrap()
        .format("%Y%m%d%H%M%S +0000")
        .to_string()
}

fn render(nodes: &[Node]) -> String {
    let mut xml = String::from("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<tv>\n");
    for n in nodes {
        match n {
            Node::Channel { id, name } => xml.push_str(&format!(
                "<channel id=\"{}\"><display-name>{}</display-name></channel>\n",
                esc(id),
                esc(name)
            )),
            Node::Programme {
                channel,
                start,
                stop,
                title,
            } => {
                let stop = stop
                    .map(|s| format!(" stop=\"{}\"", stamp(s)))
                    .unwrap_or_default();
                xml.push_str(&format!(
                    "<programme start=\"{}\"{stop} channel=\"{}\"><title>{}</title></programme>\n",
                    stamp(*start),
                    esc(channel),
                    esc(title)
                ));
            }
        }
    }
    xml.push_str("</tv>\n");
    xml
}

/// The parser's text rule: first 512 (or 1024) chars, whitespace runs
/// collapsed to one space, trimmed.
fn tidy(s: &str, max: usize) -> String {
    let cut: String = s.chars().take(max).collect();
    cut.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// What `parse` must emit for `nodes`, in order (xmltv.rs module docs and
/// `finish_programme`): blank channel ids are dropped; a stop-less programme
/// ends where the next programme of its channel starts (start + 1 h when
/// that one does not start later, or none follows: those come last, by
/// channel then start); a programme whose stop is not after its start is
/// dropped.
fn model(nodes: &[Node]) -> Vec<XmltvItem> {
    let mut out = Vec::new();
    let mut pending: HashMap<String, XmltvProgramme> = HashMap::new();
    for n in nodes {
        match n {
            Node::Channel { id, name } => {
                let id = id.trim();
                if !id.is_empty() {
                    let name = tidy(name, 1024);
                    out.push(XmltvItem::Channel(iptv_core::epg::xmltv::XmltvChannel {
                        id: id.to_string(),
                        display_name: if name.is_empty() {
                            id.to_string()
                        } else {
                            name
                        },
                        icon: None,
                    }));
                }
            }
            Node::Programme {
                channel,
                start,
                stop,
                title,
            } => {
                let channel = channel.trim();
                if channel.is_empty() {
                    continue;
                }
                let start = BASE + start * 1800;
                if let Some(mut prev) = pending.remove(channel) {
                    prev.stop = if prev.start < start {
                        start
                    } else {
                        prev.start + 3600
                    };
                    out.push(XmltvItem::Programme(prev));
                }
                let p = XmltvProgramme {
                    channel: channel.to_string(),
                    start,
                    stop: start,
                    title: tidy(title, 512),
                    description: None,
                    category: None,
                    icon: None,
                };
                match stop.map(|s| BASE + s * 1800) {
                    None => {
                        pending.insert(channel.to_string(), p);
                    }
                    Some(stop) if stop > start => {
                        out.push(XmltvItem::Programme(XmltvProgramme { stop, ..p }))
                    }
                    Some(_) => {}
                }
            }
        }
    }
    let mut rest: Vec<_> = pending.into_values().collect();
    rest.sort_by(|a, b| a.channel.cmp(&b.channel).then(a.start.cmp(&b.start)));
    for mut p in rest {
        p.stop = p.start + 3600;
        out.push(XmltvItem::Programme(p));
    }
    out
}

proptest! {
    #![proptest_config(config(4_000))]

    /// `parse_xmltv_date` agrees with chrono's calendar for every supported
    /// form: 8/10/12/14 digits, fractional seconds, every offset form.
    #[test]
    fn xmltv_date_matches_chrono((text, want) in xmltv_date()) {
        prop_assert_eq!(parse_xmltv_date(&text), Some(want), "{}", text);
    }

    /// `parse` emits exactly the model's channels and programmes, in order:
    /// unescaped, whitespace-collapsed and capped text; trimmed ids; stops
    /// inferred from the next programme of the channel; stop > start.
    #[test]
    fn xmltv_parse_matches_model(nodes in proptest::collection::vec(xml_node(), 1..30)) {
        let xml = render(&nodes);
        let want = model(&nodes);
        let mut got = Vec::new();
        let res = parse(xml.as_bytes(), Window::unbounded(), &mut |item| {
            got.push(item);
            Ok(())
        });
        if want.is_empty() {
            prop_assert!(res.is_err(), "an empty guide must be refused");
        } else {
            let stats = res.map_err(|e| TestCaseError::fail(format!("{e}\n{xml}")))?;
            prop_assert_eq!(stats.programmes + stats.channels, want.len() as u64);
            prop_assert_eq!(got, want, "{}", xml);
        }
    }
}

// ---------------------------------------------------------------- provider URLs

/// Credentials and ids, including every URL delimiter.
fn credential() -> impl Strategy<Value = String> {
    prop_oneof![
        3 => proptest::collection::vec(any::<char>(), 0..10).prop_map(|v| v.into_iter().collect::<String>()),
        2 => prop::sample::select(vec![
            "user", "a/b", "p?w", "p#w", "100%", "a b", " pad ", "é", "%2F", "a;b", "a@b:c", "\\",
            "...", "a.", ".a",
        ])
        .prop_map(str::to_string),
    ]
}

/// The decoded path segments of `url`.
fn segments(url: &str) -> Vec<String> {
    let u = url::Url::parse(url).unwrap_or_else(|e| panic!("{url}: {e}"));
    u.path_segments()
        .unwrap()
        .map(|s| {
            percent_encoding::percent_decode_str(s)
                .decode_utf8_lossy()
                .into_owned()
        })
        .collect()
}

/// A path segment the URL standard resolves away (`.`, `..` and their
/// percent-encoded forms): such a username or password cannot be sent in
/// an Xtream path at all.
fn dot_segment(s: &str) -> bool {
    matches!(
        s.to_ascii_lowercase().as_str(),
        "." | ".." | "%2e" | ".%2e" | "%2e." | "%2e%2e"
    )
}

proptest! {
    #![proptest_config(config(4_000))]

    /// Every Xtream stream URL keeps username, password and id in their own
    /// path segment: none of their characters adds, removes or moves one.
    #[test]
    fn xtream_urls_keep_credentials_in_their_segments(
        user in credential(),
        pass in credential(),
        id in credential(),
    ) {
        prop_assume!(!dot_segment(user.trim()) && !dot_segment(&pass));
        for (kind, url) in [
            ("live", live_url("http://h:8080/base", &user, &pass, &id, "ts")),
            ("movie", movie_url("http://h:8080/base", &user, &pass, &id, "mkv")),
            ("series", episode_url("http://h:8080/base", &user, &pass, &id, "mp4")),
        ] {
            let seg = segments(&url);
            let ext = url.rsplit('.').next().unwrap();
            prop_assert_eq!(seg.len(), 5, "{}", url);
            prop_assert_eq!(&seg[0], "base");
            prop_assert_eq!(&seg[1], kind);
            prop_assert_eq!(&seg[2], user.trim());
            prop_assert_eq!(&seg[3], &pass);
            prop_assert_eq!(seg[4].clone(), format!("{}.{ext}", id.trim()));
        }
    }

    /// Stalker request URLs carry every parameter back unchanged (`cmd` is
    /// sent nearly raw by design, so only its `%`-free values round-trip).
    #[test]
    fn stalker_request_params_round_trip(
        values in proptest::collection::vec(credential(), 1..4),
        cmd in credential(),
    ) {
        let mut params: Vec<(String, String)> = values
            .iter()
            .enumerate()
            .map(|(i, v)| (format!("k{i}"), v.clone()))
            .collect();
        let cmd_round_trips = !cmd.contains(['%', '+']);
        params.push(("cmd".into(), cmd.clone()));
        let url = build_request_url("http://portal/stalker_portal/server/load.php?old=1#f", &params);
        let parsed = url::Url::parse(&url).unwrap();
        let got: Vec<(String, String)> = parsed.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        prop_assert_eq!(got.len(), params.len() + 1, "{}", url);
        for (i, (k, v)) in params.iter().enumerate() {
            prop_assert_eq!(&got[i].0, k);
            if k != "cmd" || cmd_round_trips {
                prop_assert_eq!(&got[i].1, v, "{}", url);
            }
        }
        prop_assert_eq!(&got[params.len()], &("JsHttpRequest".to_string(), "1-xml".to_string()));
    }

    /// `normalize_mac` returns the canonical `XX:XX:XX:XX:XX:XX` form and is
    /// idempotent (stored MACs are normalized again on every use).
    #[test]
    fn stalker_mac_is_canonical(raw in prop_oneof![
        "[0-9a-fA-F]{2}([:.\\- ]?[0-9a-fA-F]{2}){5}",
        any::<String>(),
    ]) {
        if let Some(mac) = normalize_mac(&raw) {
            prop_assert_eq!(mac.len(), 17);
            for (i, b) in mac.bytes().enumerate() {
                if i % 3 == 2 {
                    prop_assert_eq!(b, b':');
                } else {
                    prop_assert!(b.is_ascii_digit() || (b'A'..=b'F').contains(&b), "{}", mac);
                }
            }
            prop_assert_eq!(normalize_mac(&mac), Some(mac.clone()));
        }
    }

    /// The server clock offset is a whole quarter hour within +-14 h, for
    /// any provider `timestamp_now` and wall clock.
    #[test]
    fn xtream_server_offset_is_bounded(
        ts in prop_oneof![any::<i64>(), 1_700_000_000i64..1_900_000_000],
        wall in prop_oneof![
            "20[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|1[0-9]|2[0-8]) ([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]",
            any::<String>(),
        ],
    ) {
        let off = server_offset_seconds(Some(ts), Some(&wall));
        prop_assert!(off.abs() <= 14 * 3600 && off % 900 == 0, "{}", off);
    }
}

// ---------------------------------------------------------------- provider EPG

/// A provider time field: unix seconds or milliseconds (as numbers or text),
/// local date text, extremes and junk.
fn time_value() -> impl Strategy<Value = serde_json::Value> {
    use serde_json::{json, Value};
    prop_oneof![
        3 => (1_600_000_000i64..1_800_000_000).prop_map(|t| json!(t)),
        2 => (1_600_000_000i64..1_800_000_000).prop_map(|t| json!(t.to_string())),
        1 => (1_600_000_000_000i64..1_800_000_000_000).prop_map(|t| json!(t)),
        1 => any::<i64>().prop_map(|t| json!(t)),
        1 => prop::sample::select(vec![0i64, -1, 1, 100_000_000_000, 100_000_000_001, 253_402_300_799, 253_402_300_800])
            .prop_map(|t| json!(t)),
        2 => "(19|20|99|00)[0-9]{2}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]) ([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?"
            .prop_map(Value::String),
        1 => any::<f64>().prop_map(|f| json!(f)),
        1 => any::<String>().prop_map(Value::String),
        1 => Just(Value::Null),
    ]
}

/// RFC 3339 text to unix seconds; panics on anything else.
fn instant(s: &str) -> i64 {
    chrono::DateTime::parse_from_rfc3339(s)
        .unwrap_or_else(|e| panic!("{s:?}: {e}"))
        .timestamp()
}

proptest! {
    #![proptest_config(config(4_000))]

    /// Xtream short EPG: every programme has RFC 3339 times with end > start,
    /// starts strictly increase (sorted, one per start) and at most `limit`
    /// come back, whatever the panel sends and whatever the server offset.
    #[test]
    fn xtream_short_epg_is_ordered(
        rows in proptest::collection::vec(
            (time_value(), time_value(), time_value(), any::<Option<String>>(), prop::option::of("[A-Za-z0-9+/]{0,12}={0,2}")),
            0..12,
        ),
        offset in -14i64 * 3600..=14 * 3600,
        limit in 0usize..16,
    ) {
        use iptv_core::xtream::raw::RawEpgListing;
        use iptv_core::xtream::service::map_short_epg;
        let listings: Vec<RawEpgListing> = rows
            .iter()
            .map(|(start, stop, end, epg_id, title)| {
                let v = serde_json::json!({
                    "start_timestamp": start, "stop_timestamp": stop, "end_timestamp": end,
                    "start": start, "end": end, "epg_id": epg_id, "title": title,
                });
                serde_json::from_value(v).unwrap()
            })
            .collect();
        let out = map_short_epg(listings, "fallback", offset, limit);
        prop_assert!(out.len() <= limit);
        let mut last = i64::MIN;
        for p in &out {
            let (s, e) = (instant(&p.start), instant(&p.end));
            prop_assert!(e > s, "{:?}", p);
            prop_assert!(s > last, "starts must strictly increase: {:?}", out);
            prop_assert!(!p.title.is_empty());
            last = s;
        }
    }

    /// Stalker EPG entries: start and end are RFC 3339 and end is never
    /// before start (the lexical comparison in `epg_program` is sound).
    #[test]
    fn stalker_epg_program_end_not_before_start(
        fields in proptest::collection::vec(
            (prop::sample::select(vec!["start_timestamp", "time", "start", "stop_timestamp", "time_to", "stop", "end", "duration"]), time_value()),
            0..6,
        ),
    ) {
        use iptv_core::stalker::mapping::epg_program;
        let v = serde_json::Value::Object(fields.into_iter().map(|(k, v)| (k.to_string(), v)).collect());
        if let Some(p) = epg_program("ch", &v) {
            prop_assert!(instant(&p.end) >= instant(&p.start), "{:?} from {}", p, v);
        }
    }
}
