//! Property tests for M3U parsing and import bugs fixed in 01d52158 (text
//! decoding), b11ae185 (gzip input, header defaults) and ad3742f3 (content
//! type, catch-up aliases).

use iptv_core::catalog::catchup_usable;
use iptv_core::m3u::importer::classify;
use iptv_core::m3u::parser::{parse_str, M3uEntry, M3uReader};
use iptv_core::model::ContentType;
use proptest::prelude::*;
use std::io::Write;

/// Channel names with ASCII, Latin, Cyrillic and CJK letters (no commas or
/// quotes, which the EXTINF syntax gives a meaning).
fn channel_name() -> impl Strategy<Value = String> {
    "[A-Za-z0-9éßЖж中文 ]{1,20}".prop_filter("non-blank", |s| !s.trim().is_empty())
}

fn playlist(names: &[String]) -> String {
    let mut text = String::from("#EXTM3U\n");
    for (i, name) in names.iter().enumerate() {
        text.push_str(&format!(
            "#EXTINF:-1 group-title=\"G\",{name}\nhttp://h.example/live/{i}.ts\n"
        ));
    }
    text
}

fn names_of(bytes: &[u8]) -> Vec<String> {
    M3uReader::new(bytes).map(|e| e.name).collect()
}

fn trimmed(names: &[String]) -> Vec<String> {
    names.iter().map(|n| n.trim().to_string()).collect()
}

proptest! {
    /// 01d52158: UTF-16 playlists (with a byte order mark, or BOM-less
    /// starting with `#EXTM3U`) were read as UTF-8 and lost every entry.
    #[test]
    fn utf16_playlists_parse_like_utf8(
        names in prop::collection::vec(channel_name(), 1..6),
        le in any::<bool>(),
        bom in any::<bool>(),
    ) {
        let text = playlist(&names);
        let mut bytes = Vec::new();
        if bom {
            bytes.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] });
        }
        for unit in text.encode_utf16() {
            bytes.extend_from_slice(&if le { unit.to_le_bytes() } else { unit.to_be_bytes() });
        }
        prop_assert_eq!(names_of(&bytes), trimmed(&names));
    }

    /// 01d52158: bytes that are not UTF-8 became U+FFFD instead of their
    /// Windows-1252 letters, and the UTF-8 text around them must stay UTF-8.
    #[test]
    fn latin1_bytes_decode_as_cp1252_beside_utf8(
        latin in "[\u{A1}-\u{BF}]{1,6}",
        utf8 in "[ЖжéČ中]{1,4}",
    ) {
        // U+00A1..U+00BF are single bytes 0xA1..0xBF in Latin-1: UTF-8
        // continuation bytes, never valid on their own.
        let mut bytes = b"#EXTM3U\n#EXTINF:-1,A ".to_vec();
        bytes.extend(latin.chars().map(|c| c as u32 as u8));
        bytes.push(b' ');
        bytes.extend_from_slice(utf8.as_bytes());
        bytes.extend_from_slice(b"\nhttp://h.example/1.ts\n");
        prop_assert_eq!(names_of(&bytes), vec![format!("A {latin} {utf8}")]);
    }

    /// b11ae185: a gzip playlist served without Content-Encoding (or a
    /// `.m3u.gz` file) parsed as binary junk.
    #[test]
    fn gzip_playlists_parse_like_plain(names in prop::collection::vec(channel_name(), 1..6)) {
        let text = playlist(&names);
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(text.as_bytes()).unwrap();
        let bytes = gz.finish().unwrap();
        prop_assert_eq!(names_of(&bytes), trimmed(&names));
    }

    /// b11ae185: the header `tvg-shift` was ignored; it is the default of
    /// every entry without its own.
    #[test]
    fn header_tvg_shift_is_the_entry_default(
        header_shift in -12i32..=12,
        own in prop::collection::vec(prop::option::of(-12i32..=12), 1..6),
    ) {
        let mut text = format!("#EXTM3U tvg-shift=\"{header_shift}\"\n");
        for (i, s) in own.iter().enumerate() {
            let attr = s.map(|s| format!(" tvg-shift=\"{s}\"")).unwrap_or_default();
            text.push_str(&format!("#EXTINF:-1{attr},Ch {i}\nhttp://h.example/{i}.ts\n"));
        }
        let (entries, _, _) = parse_str(&text);
        let shifts: Vec<Option<String>> = entries.into_iter().map(|e| e.tvg_shift).collect();
        let want: Vec<Option<String>> = own
            .iter()
            .map(|s| Some(s.unwrap_or(header_shift).to_string()))
            .collect();
        prop_assert_eq!(shifts, want);
    }

    /// b11ae185: an unquoted header guide list (`url-tvg=http://a,http://b`)
    /// kept only the first guide.
    #[test]
    fn unquoted_header_guide_lists_keep_every_url(
        hosts in prop::collection::btree_set("[a-z]{3,8}", 1..5),
        key in prop::sample::select(vec!["url-tvg", "x-tvg-url"]),
    ) {
        let urls: Vec<String> = hosts.iter().map(|h| format!("http://{h}.example/epg.xml")).collect();
        let text = format!("#EXTM3U {key}={}\n#EXTINF:-1,A\nhttp://h.example/1.ts\n", urls.join(","));
        let (_, header, _) = parse_str(&text);
        prop_assert_eq!(header.epg_urls, urls);
    }

    /// ad3742f3: Xtream `m3u_plus` movies and episodes (`/movie/` and
    /// `/series/` paths) landed in Live TV unless their group said "movie".
    #[test]
    fn xtream_vod_paths_are_movies_in_any_group(
        kind in prop::sample::select(vec!["movie", "series", "MOVIE"]),
        user in "[a-z0-9]{1,8}",
        id in 1u32..1_000_000,
        ext in prop::sample::select(vec!["mkv", "mp4", "avi", "ts", "m3u8"]),
        group in prop::option::of(prop::sample::select(vec!["EN | Action", "News", "Kids", "Drama", ""])),
    ) {
        let entry = M3uEntry {
            name: "Title".into(),
            url: format!("http://h.example:8080/{kind}/{user}/pw/{id}.{ext}"),
            group: group.map(str::to_string),
            ..M3uEntry::default()
        };
        prop_assert_eq!(classify(&entry), ContentType::Movie);
    }

    /// ad3742f3: the `timeshift` catch-up alias (served by the URL builder)
    /// did not enable a channel's archive at import.
    #[test]
    fn builder_catchup_aliases_enable_the_archive(
        kind in prop::sample::select(vec!["default", "append", "shift", "timeshift", "xc", "flussonic", "flussonic-hls", "flussonic-ts", "fs"]),
        upper in prop::collection::vec(any::<bool>(), 16),
        pad in prop::sample::select(vec!["", " ", "\t"]),
    ) {
        let cased: String = kind
            .chars()
            .zip(upper.iter().cycle())
            .map(|(c, up)| if *up { c.to_ascii_uppercase() } else { c })
            .collect();
        prop_assert!(catchup_usable(&format!("{pad}{cased}{pad}")), "{cased}");
    }
}

/// The concrete cases from the fixes.
#[test]
fn m3u_regression_seeds() {
    let (entries, _, _) =
        parse_str("#EXTM3U\n#EXTINF:-1 group-title=\"EN | Action\",Dune (2021)\nhttp://h:8080/movie/u/p/1001.mkv\n");
    assert_eq!(classify(&entries[0]), ContentType::Movie);
    assert!(catchup_usable("timeshift"));
    let (_, header, _) = parse_str("#EXTM3U url-tvg=http://a/e.xml,http://b/e.xml\n");
    assert_eq!(header.epg_urls, ["http://a/e.xml", "http://b/e.xml"]);
}
