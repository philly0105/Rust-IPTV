//! Synthetic inputs shared by the criterion benches, all deterministic: an
//! Xtream-style `m3u_plus` playlist and a multi-day XMLTV guide for the parse
//! and load benches, and an `AppState` in a temp dir with a large catalog
//! (names in several scripts) for the search and stream-start benches.
#![allow(dead_code)]

use iptv_core::catalog::{replace_catalog, CategoryRow, ItemRow};
use iptv_core::events::NoopSink;
use iptv_core::model::ContentType;
use iptv_core::AppState;
use serde_json::json;
use std::fmt::Write as _;
use std::io::Write as _;
use std::sync::Arc;

/// A playlist of `n` entries shaped like an Xtream panel's `m3u_plus` list:
/// half live channels (country-tagged names and groups, a quarter with
/// catch-up attributes, some non-ASCII names), a quarter movies (`/movie/`
/// URLs) and a quarter series episodes (`/series/` URLs named `Show S01 E02`,
/// 24 episodes per show). `token` goes into every stream URL, so two lists
/// with different tokens are the same catalog with rotated credentials.
pub fn m3u_plus(n: usize, token: &str) -> Vec<u8> {
    const COUNTRIES: [&str; 8] = ["US", "UK", "FR", "DE", "ES", "IT", "CA", "AR"];
    const LIVE_KINDS: [&str; 6] = ["SPORTS", "NEWS", "MOVIES", "KIDS", "MUSIC", "ENTERTAINMENT"];
    const QUALITY: [&str; 4] = ["HD", "FHD", "4K", "SD"];
    const GENRES: [&str; 8] = [
        "ACTION",
        "COMEDY",
        "DRAMA",
        "HORROR",
        "THRILLER",
        "FAMILY",
        "SCI-FI",
        "DOCUMENTARY",
    ];
    let mut s = String::with_capacity(n * 260);
    s.push_str("#EXTM3U\n");
    let live = n / 2;
    let movies = n / 4;
    let episodes = n - live - movies;
    for i in 0..live {
        let country = COUNTRIES[i % COUNTRIES.len()];
        let kind = LIVE_KINDS[(i / 7) % LIVE_KINDS.len()];
        let group_no = (i / 40) % 300;
        let q = QUALITY[i % QUALITY.len()];
        let accent = if i.is_multiple_of(50) { " Séries" } else { "" };
        let name = format!("{country}| Channel {i}{accent} {q}");
        let catchup = if i.is_multiple_of(4) {
            " catchup=\"xc\" catchup-days=\"7\""
        } else {
            ""
        };
        let _ = write!(
            s,
            "#EXTINF:-1 tvg-id=\"ch{i}.{cc}\" tvg-name=\"{name}\" tvg-logo=\"http://logos.example.net/live/{i}.png\" group-title=\"{country}| {kind} {group_no}\"{catchup},{name}\nhttp://line.example.net:8080/live/{token}/secret/{id}.ts\n",
            cc = country.to_ascii_lowercase(),
            id = 100_000 + i,
        );
    }
    for i in 0..movies {
        let genre = GENRES[i % GENRES.len()];
        let year = 1980 + (i % 45);
        let ext = if i.is_multiple_of(3) { "mp4" } else { "mkv" };
        let name = format!("EN - The Movie Number {i} ({year})");
        let _ = write!(
            s,
            "#EXTINF:-1 tvg-id=\"\" tvg-name=\"{name}\" tvg-logo=\"http://img.example.net/movie/{i}.jpg\" group-title=\"VOD | {genre}\",{name}\nhttp://line.example.net:8080/movie/{token}/secret/{id}.{ext}\n",
            id = 500_000 + i,
        );
    }
    for i in 0..episodes {
        let show = i / 24;
        let season = 1 + (i % 24) / 12;
        let episode = 1 + i % 12;
        let genre = GENRES[show % GENRES.len()];
        let name = format!("EN - Show {show} S{season:02} E{episode:02}");
        let _ = write!(
            s,
            "#EXTINF:-1 tvg-id=\"\" tvg-name=\"{name}\" tvg-logo=\"http://img.example.net/series/{show}.jpg\" group-title=\"SERIES | {genre}\",{name}\nhttp://line.example.net:8080/series/{token}/secret/{id}.mp4\n",
            id = 900_000 + i,
        );
    }
    s.into_bytes()
}

/// Gzip of `bytes` at the default level.
pub fn gzip(bytes: &[u8]) -> Vec<u8> {
    let mut enc = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    enc.write_all(bytes).unwrap();
    enc.finish().unwrap()
}

/// An XMLTV guide of `channels` channels over `days` days, listed channel by
/// channel as most grabbers write it. Programmes run 30, 60, 90 and 60
/// minutes in turn (one an hour on average), starting a day before `now`
/// so every one is inside the ingest window. Each has a title, a
/// description, a category, and on most an icon and an episode number;
/// some titles carry entities.
pub fn xmltv(channels: usize, days: i64, now: i64) -> Vec<u8> {
    const MINUTES: [i64; 4] = [30, 60, 90, 60];
    const CATEGORIES: [&str; 5] = ["News", "Sports", "Movie", "Series", "Kids"];
    let base = now - now % 3600 - 86_400;
    let end = base + days * 86_400;
    let fmt = |t: i64| {
        chrono::DateTime::from_timestamp(t, 0)
            .unwrap()
            .format("%Y%m%d%H%M%S +0000")
            .to_string()
    };
    let mut s = String::with_capacity(channels * (days as usize) * 24 * 480);
    s.push_str("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE tv SYSTEM \"xmltv.dtd\">\n<tv generator-info-name=\"bench\">\n");
    for c in 0..channels {
        let _ = write!(
            s,
            "  <channel id=\"ch{c}.example\">\n    <display-name lang=\"en\">Channel {c} HD</display-name>\n    <icon src=\"http://logos.example.net/ch{c}.png\" />\n  </channel>\n"
        );
    }
    for c in 0..channels {
        let mut t = base;
        let mut k = 0usize;
        while t < end {
            let stop = t + MINUTES[k % MINUTES.len()] * 60;
            let amp = if k.is_multiple_of(5) {
                " &amp; Friends"
            } else {
                ""
            };
            let _ = write!(
                s,
                "  <programme start=\"{}\" stop=\"{}\" channel=\"ch{c}.example\">\n    <title lang=\"en\">Programme {k} on {c}{amp}</title>\n    <desc lang=\"en\">Episode {k}: a description long enough to look like a real guide entry, with an entity &quot;here&quot; and a few more words about the plot.</desc>\n    <category lang=\"en\">{}</category>\n",
                fmt(t),
                fmt(stop),
                CATEGORIES[(c + k) % CATEGORIES.len()],
            );
            if k % 4 != 3 {
                let _ = write!(
                    s,
                    "    <icon src=\"http://img.example.net/p/{c}/{k}.jpg\" />\n    <episode-num system=\"xmltv_ns\">{}.{}.</episode-num>\n",
                    k / 20,
                    k % 20
                );
            }
            s.push_str("  </programme>\n");
            t = stop;
            k += 1;
        }
    }
    s.push_str("</tv>\n");
    s.into_bytes()
}

/// Channel names: Latin, Cyrillic, Arabic, Greek, CJK, Devanagari, Turkish.
pub const CHANNEL_NAMES: [&str; 24] = [
    "Sky Sports Main Event",
    "BBC One",
    "ESPN 2",
    "Canal+ Sport",
    "Rai Uno",
    "beIN Sports",
    "Fox News",
    "Discovery Channel",
    "National Geographic",
    "Cartoon Network",
    "Первый канал",
    "Россия 1",
    "НТВ Мир",
    "Матч ТВ",
    "الجزيرة",
    "MBC مصر",
    "روتانا سينما",
    "ΕΡΤ1",
    "Σκάι",
    "中央电视台",
    "凤凰卫视",
    "NHK 総合",
    "आज तक",
    "TRT Spor Türk",
];
pub const TAGS: [&str; 8] = ["US", "UK", "DE", "FR", "RU", "AR", "GR", "IN"];
pub const QUALITIES: [&str; 5] = ["", " HD", " FHD", " 4K", " SD"];

/// Movie and series title words in the same scripts.
pub const WORDS: [&str; 36] = [
    "Amber",
    "Atlas",
    "Autumn",
    "Blue",
    "Bridge",
    "Cedar",
    "Dawn",
    "Ember",
    "Falcon",
    "Frost",
    "Garden",
    "Harbor",
    "Iron",
    "Knight",
    "Lantern",
    "Midnight",
    "Orchard",
    "River",
    "Silver",
    "Thunder",
    "Winter",
    "Zenith",
    "Тихий",
    "Дон",
    "Война",
    "Мир",
    "الصحراء",
    "القمر",
    "Οδύσσεια",
    "Ήλιος",
    "千と千尋",
    "神隠し",
    "赤壁",
    "दिल",
    "Şehir",
    "Gölge",
];

pub fn channel_title(i: usize) -> String {
    format!(
        "{}| {}{} {:05}",
        TAGS[(i / 11) % TAGS.len()],
        CHANNEL_NAMES[i % CHANNEL_NAMES.len()],
        QUALITIES[(i / 3) % QUALITIES.len()],
        i
    )
}

pub fn vod_title(i: usize) -> String {
    let n = WORDS.len();
    let the = if i.is_multiple_of(3) { "The " } else { "" };
    format!(
        "{} {the}{} {} ({}) {i}",
        TAGS[(i / 7) % TAGS.len()],
        WORDS[i % n],
        WORDS[(i / n) % n],
        1960 + i % 66
    )
}

pub fn categories(prefix: &str, n: usize) -> Vec<CategoryRow> {
    (0..n)
        .map(|c| CategoryRow {
            category_id: format!("{prefix}c{c}"),
            name: format!("{} | Group {c}", TAGS[c % TAGS.len()]),
            position: c as i64,
        })
        .collect()
}

pub fn live_row(sid: &str, i: usize, groups: usize) -> ItemRow {
    ItemRow {
        source_id: sid.to_owned(),
        content_type: ContentType::Live,
        item_id: format!("{i}"),
        category_id: format!("lc{}", i % groups),
        title: channel_title(i),
        number: Some(i as i64 + 1),
        logo_url: Some(format!("http://logo.example/{i}.png")),
        epg_channel_id: Some(format!("ch{}.example", i % 5_000)),
        url: Some(format!("http://stream.example/live/{i}.ts")),
        archive_hours: i.is_multiple_of(4).then_some(72),
        position: i as i64,
        ..Default::default()
    }
}

pub fn vod_row(sid: &str, ct: ContentType, prefix: &str, i: usize, cats: usize) -> ItemRow {
    ItemRow {
        source_id: sid.to_owned(),
        content_type: ct,
        item_id: format!("{prefix}{i}"),
        category_id: format!("{prefix}c{}", i % cats),
        title: vod_title(i + if prefix == "s" { 500_000 } else { 0 }),
        poster_url: Some(format!("http://img.example/{prefix}/{i}.jpg")),
        rating: (!i.is_multiple_of(11)).then(|| ((i * 37) % 100) as f64 / 10.0),
        year: (!i.is_multiple_of(13)).then(|| 1950 + ((i * 7) % 76) as i64),
        url: Some(format!("http://vod.example/{prefix}/{i}.mkv")),
        container_extension: Some("mkv".into()),
        extra: json!({"plot": "A long plot line that makes the row as wide as a provider's.", "genres": ["Drama"]}),
        position: i as i64,
        ..Default::default()
    }
}

pub struct Env {
    pub _dir: tempfile::TempDir,
    pub state: Arc<AppState>,
}

/// A fresh state with the Xtream importer registered.
pub async fn env() -> Env {
    let dir = tempfile::tempdir().unwrap();
    let state = AppState::new(dir.path().to_path_buf(), Arc::new(NoopSink), false)
        .await
        .unwrap();
    iptv_core::xtream::init(state.clone()).await.unwrap();
    Env { _dir: dir, state }
}

/// Inserts an Xtream source row whose server is never contacted.
pub async fn xtream_source(state: &AppState, id: &str) {
    let cfg =
        json!({"serverUrl": "http://127.0.0.1:9", "username": "u", "password": "p"}).to_string();
    let id = id.to_string();
    state
        .db_call(move |c| {
            c.execute(
                "INSERT INTO sources (id, kind, name, config_json) VALUES (?1, 'xtream', ?1, ?2)",
                rusqlite::params![id, cfg],
            )?;
            Ok(())
        })
        .await
        .unwrap();
}

/// `channels` live channels on source `live`, and `movies` movies and
/// `series` series on source `vod`.
pub async fn seed(state: &AppState, channels: usize, movies: usize, series: usize) {
    xtream_source(state, "live").await;
    xtream_source(state, "vod").await;
    state
        .db_call(move |c| {
            replace_catalog(
                c,
                "live",
                ContentType::Live,
                &categories("l", 300),
                &mut (0..channels).map(|i| live_row("live", i, 300)),
            )?;
            for (ct, prefix, n) in [
                (ContentType::Movie, "m", movies),
                (ContentType::Series, "s", series),
            ] {
                if n > 0 {
                    replace_catalog(
                        c,
                        "vod",
                        ct,
                        &categories(prefix, 150),
                        &mut (0..n).map(|i| vod_row("vod", ct, prefix, i, 150)),
                    )?;
                }
            }
            iptv_core::db::checkpoint_truncate(c);
            Ok(())
        })
        .await
        .unwrap();
}
