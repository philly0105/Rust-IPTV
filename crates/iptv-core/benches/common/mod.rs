//! Fixtures shared by the criterion benches: an `AppState` in a temp dir
//! and a large catalog with names in several scripts.
#![allow(dead_code)]

use iptv_core::catalog::{replace_catalog, CategoryRow, ItemRow};
use iptv_core::events::NoopSink;
use iptv_core::model::ContentType;
use iptv_core::AppState;
use serde_json::json;
use std::sync::Arc;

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
