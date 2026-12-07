//! Property tests for name rules that fixed bugs (hardening run, bugs-rust-1):
//!
//! - 552ee3a5: a quality marker inside a compound group tag ("4K-DE - ",
//!   "[DE-4K] ", "UK HD | ") counted for nothing.
//! - 5b065ff6: `The Office [US]` and `The Office [UK]` were one series; a
//!   tvg-name without an episode marker did not name the show; versions of
//!   one episode took their ids in playlist order.

use iptv_core::live::matcher::{quality, signature, Quality};
use iptv_core::m3u::series::{detect, stored_episodes};
use iptv_core::m3u::{parse_str, RowBuilder};
use iptv_core::model::ContentType;
use proptest::prelude::*;
use proptest::sample::{select, subsequence};
use std::collections::HashMap;

const MARKERS: &[(&str, Quality)] = &[
    ("4K", Quality::Uhd),
    ("UHD", Quality::Uhd),
    ("FHD", Quality::Fhd),
    ("HD", Quality::Hd),
    ("SD", Quality::Sd),
];
const COUNTRIES: &[&str] = &["DE", "UK", "FR", "IT", "ES", "NL", "PL", "TR"];
const CHANNELS: &[&str] = &[
    "Das Erste",
    "Sky Cinema",
    "BBC One",
    "Rai Uno",
    "Canal+",
    "ZDF Info",
    "Eurosport 1",
    "Film4",
];

/// How a provider writes a group tag that holds a quality marker and a
/// country code.
fn tagged(form: u8, marker: &str, country: &str, channel: &str) -> String {
    match form {
        0 => format!("{marker}-{country} - {channel}"),
        1 => format!("{country}-{marker} - {channel}"),
        2 => format!("[{country}-{marker}] {channel}"),
        3 => format!("[{marker}-{country}] {channel}"),
        4 => format!("{country} {marker} | {channel}"),
        _ => format!("{marker} {country} | {channel}"),
    }
}

proptest! {
    /// 552ee3a5: the marker in a tag of several words is the channel's
    /// quality, in `quality` and in `signature` alike.
    #[test]
    fn quality_reads_a_marker_inside_a_compound_group_tag(
        (marker, want) in select(MARKERS),
        country in select(COUNTRIES),
        channel in select(CHANNELS),
        form in 0u8..6,
    ) {
        let name = tagged(form, marker, country, channel);
        prop_assert_eq!(quality(&name), Some(want), "{}", name);
        prop_assert_eq!(signature(&name).quality, Some(want), "{}", name);
    }
}

#[test]
fn quality_reads_a_marker_inside_a_compound_group_tag_seeds() {
    for (name, want) in [
        ("4K-DE - Das Erste", Quality::Uhd),
        ("[DE-4K] Das Erste", Quality::Uhd),
        ("UK HD | Sky", Quality::Hd),
        ("FULL HD | Sky", Quality::Fhd),
    ] {
        assert_eq!(quality(name), Some(want), "{name}");
    }
}

const TITLE_WORDS: &[&str] = &[
    "The",
    "Office",
    "Dark",
    "Shameless",
    "Skins",
    "Ghosts",
    "Couples",
    "House",
    "Lost",
    "Queer",
    "Folk",
    "Being",
    "Human",
    "Coupling",
    "Wilfred",
];
const LOCAL_TAGS: &[&str] = &["US", "UK", "AU", "CA", "NZ", "IE"];
const EPISODE_WORDS: &[&str] = &[
    "Pilot",
    "Secrets",
    "Lies",
    "Homecoming",
    "Finale",
    "Origins",
    "Reunion",
    "Crossroads",
];
const LANGS: &[&str] = &["DE", "EN", "ES", "FR", "IT", "NL", "PL"];

fn extinf(attrs: &str, name: &str, url: &str) -> String {
    format!("#EXTINF:-1 {attrs},{name}\n{url}\n")
}

/// The series rows of a playlist, grouped as an import groups them.
fn series_of(text: &str) -> Vec<iptv_core::catalog::ItemRow> {
    let mut b = RowBuilder::new("s");
    for e in parse_str(text).0 {
        let row = b.push(e);
        assert!(
            row.as_ref()
                .is_none_or(|r| r.content_type != ContentType::Series),
            "push holds episodes back"
        );
    }
    b.take_series().0
}

fn words(n: std::ops::RangeInclusive<usize>) -> impl Strategy<Value = String> {
    prop::collection::vec(select(TITLE_WORDS), n).prop_map(|w| w.join(" "))
}

proptest! {
    /// 5b065ff6: local versions of a show (`[US]`, `[UK]`) are two series,
    /// and `[US]` and `(US)` one.
    #[test]
    fn country_tags_keep_local_versions_of_a_show_apart(
        title in words(1..=3),
        tags in subsequence(LOCAL_TAGS, 2).prop_shuffle(),
        lang_prefix in any::<bool>(),
    ) {
        let (a, b) = (tags[0], tags[1]);
        let prefix = if lang_prefix { "EN - " } else { "" };
        let text = format!(
            "#EXTM3U\n{}{}{}",
            extinf("group-title=\"Comedy\"", &format!("{prefix}{title} [{a}] S01E01"), "http://h/series/u/p/1.mkv"),
            extinf("group-title=\"Comedy\"", &format!("{title} [{b}] S01E01"), "http://h/series/u/p/2.mkv"),
            extinf("group-title=\"Comedy\"", &format!("{title} ({a}) S01E02"), "http://h/series/u/p/3.mkv"),
        );
        let rows = series_of(&text);
        // Each show's episode URLs: `[a]` and `(a)` together, `[b]` alone.
        let mut shows: Vec<Vec<String>> = rows
            .iter()
            .map(|r| stored_episodes(&r.extra).into_iter().map(|e| e.url).collect())
            .collect();
        shows.sort();
        let want = vec![
            vec!["http://h/series/u/p/1.mkv".to_string(), "http://h/series/u/p/3.mkv".to_string()],
            vec!["http://h/series/u/p/2.mkv".to_string()],
        ];
        prop_assert_eq!(shows, want, "{}", text);
    }

    /// 5b065ff6: `S01E02 - Secrets` with a plain `tvg-name="Dark (2017)"`
    /// belongs to the show the tvg-name names, not to the group; a tvg-name
    /// that only repeats the episode title does not name it.
    #[test]
    fn a_plain_tvg_name_names_the_show_of_an_unnamed_episode(
        show in words(1..=3),
        year in prop::option::of(1960i64..2025),
        episode in select(EPISODE_WORDS),
        (s, n) in (1i64..20, 1i64..30),
    ) {
        let show = match year {
            Some(y) => format!("{show} ({y})"),
            None => show,
        };
        let entry = |tvg: &str| {
            let text = format!(
                "#EXTM3U\n{}",
                extinf(
                    &format!("tvg-name=\"{tvg}\" group-title=\"Drama\""),
                    &format!("S{s:02}E{n:02} - {episode}"),
                    "http://h/series/u/p/1.mp4",
                )
            );
            parse_str(&text).0.remove(0)
        };
        let found = detect(&entry(&show)).expect("an episode");
        prop_assert_eq!(&found.show, &show);
        let found = detect(&entry(episode)).expect("an episode");
        prop_assert_eq!(found.show.as_str(), "Drama");
    }

    /// 5b065ff6: versions of one episode (`DE - Dark S01E02`,
    /// `EN - Dark S01E02`) keep their ids whatever order the playlist lists
    /// them in, and when a version other than the first by name leaves.
    #[test]
    fn episode_version_ids_do_not_follow_playlist_order(
        all in subsequence(LANGS, 2..=LANGS.len()),
        keep_mask in prop::collection::vec(any::<bool>(), LANGS.len()),
        seed in any::<u64>(),
        (s, n) in (1i64..10, 1i64..30),
    ) {
        let line = |lang: &str| {
            extinf(
                "group-title=\"D\"",
                &format!("{lang} - Dark S{s:02}E{n:02}"),
                &format!("http://h/series/u/p/{lang}.mkv"),
            )
        };
        let ids_of = |langs: &[&str]| -> HashMap<String, String> {
            let text = format!("#EXTM3U\n{}", langs.iter().map(|l| line(l)).collect::<String>());
            let rows = series_of(&text);
            assert_eq!(rows.len(), 1, "{text}");
            stored_episodes(&rows[0].extra)
                .into_iter()
                .map(|e| (e.title, e.id))
                .collect()
        };
        let full = ids_of(&all);
        // The first version by name stays; any others may leave.
        let mut kept: Vec<&str> = all
            .iter()
            .enumerate()
            .filter(|(i, _)| *i == 0 || keep_mask[*i])
            .map(|(_, l)| *l)
            .collect();
        // A fixed shuffle from `seed`.
        let mut x = seed | 1;
        for i in (1..kept.len()).rev() {
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            kept.swap(i, (x % (i as u64 + 1)) as usize);
        }
        let part = ids_of(&kept);
        prop_assert_eq!(part.len(), kept.len());
        for (title, id) in &part {
            prop_assert_eq!(full.get(title), Some(id), "{:?} of {:?}", title, kept);
        }
    }
}

#[test]
fn episode_version_ids_do_not_follow_playlist_order_seed() {
    let line = |lang: &str, n: u32| {
        extinf(
            "group-title=\"D\"",
            &format!("{lang} - Dark S01E02"),
            &format!("http://h/series/{n}.mkv"),
        )
    };
    let ids = |text: String| -> HashMap<String, String> {
        stored_episodes(&series_of(&text)[0].extra)
            .into_iter()
            .map(|e| (e.title, e.id))
            .collect()
    };
    let (en, de, fr) = (line("EN", 1), line("DE", 2), line("FR", 3));
    assert_eq!(
        ids(format!("#EXTM3U\n{fr}{en}{de}")),
        ids(format!("#EXTM3U\n{en}{de}{fr}"))
    );
}
