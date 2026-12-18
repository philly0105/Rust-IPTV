//! Prints what the Streaming page would make of a library: per service,
//! the playlist groups matched to it and its distinct title counts, then
//! every unmatched group whose name comes close to a service name, so a
//! missed shape or a look-alike shows up before a user sees it.
//!
//! ```text
//! cargo run -p iptv-core --example services_probe -- <data directory or iptv.db>
//! ```
//!
//! Point it at a copy of the database, never the live one: it runs the
//! additive service-index migration and an index refresh on it. It starts
//! no module runtime, makes no network request, and prints group names and
//! counts only: no URL, credential, token or MAC address. A source is shown
//! by its position in the source list, not its name.

use iptv_core::db::{open_and_migrate, DB_FILE};
use iptv_core::model::ContentType;
use iptv_core::services::index;
use iptv_core::services::query::{self, QueryEnv, Scope};
use iptv_core::services::ServiceId;
use iptv_core::CoreResult;
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

/// Words that put an unmatched group on the near-miss list.
const NEAR_MISS: [&str; 18] = [
    "netflix",
    "disney",
    "apple",
    "atv",
    "prime",
    "amazon",
    "hbo",
    "max",
    "hulu",
    "paramount",
    "peacock",
    "showtime",
    "discovery",
    "crunchy",
    "viaplay",
    "marvel",
    "pixar",
    "star wars",
];

fn main() -> ExitCode {
    let Some(arg) = std::env::args_os().nth(1) else {
        eprintln!("usage: services_probe <data directory or iptv.db copy>");
        return ExitCode::from(2);
    };
    let mut path = PathBuf::from(arg);
    if path.is_dir() {
        path = path.join(DB_FILE);
    }
    if !path.is_file() {
        eprintln!("no database at {}", path.display());
        return ExitCode::from(2);
    }
    match run(&path) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("probe failed: {e}");
            ExitCode::FAILURE
        }
    }
}

fn run(path: &std::path::Path) -> CoreResult<()> {
    let pool = open_and_migrate(path)?;
    let mut conn = pool
        .get()
        .map_err(|e| iptv_core::CoreError::Other(e.into()))?;

    let started = Instant::now();
    let report = index::refresh(&mut conn)?;
    println!(
        "index: {} pairs rebuilt, {} title rows, {} years resolved in {:?}",
        report.rebuilt,
        report.titles,
        report.years_resolved,
        started.elapsed()
    );

    // Sources by position number (1-based), never by name.
    let positions: HashMap<String, usize> = {
        let mut stmt = conn.prepare("SELECT id FROM sources ORDER BY position, id")?;
        let ids = stmt.query_map([], |r| r.get::<_, String>(0))?;
        ids.enumerate()
            .map(|(i, id)| id.map(|id| (id, i + 1)))
            .collect::<Result<_, _>>()?
    };
    let source = |id: &str| positions.get(id).copied().unwrap_or(0);

    let settings = iptv_core::state::load_settings(&conn)?;
    let env = QueryEnv {
        hide: None,
        english_only: settings.english_only,
        excluded: settings.streaming.excluded_groups.iter().cloned().collect(),
    };
    println!(
        "settings: English-only {}, {} group(s) left out",
        if settings.english_only { "on" } else { "off" },
        env.excluded.len()
    );

    for service in ServiceId::ALL {
        let groups = query::groups(&conn, service, &env)?;
        let count = |lang: &str| {
            query::count_titles(
                &conn,
                service,
                &Scope {
                    lang: Some(lang.into()),
                    ..Scope::default()
                },
                &env,
            )
        };
        let (en_movies, en_series) = count("en")?;
        let (all_movies, all_series) = count("all")?;
        println!();
        println!(
            "== {} ({}): {} group(s); English-only {en_movies} movies / {en_series} series; all languages {all_movies} movies / {all_series} series",
            service.name(),
            service.as_str(),
            groups.len(),
        );
        for g in &groups {
            let facets: Vec<&str> = g.facets.iter().map(|f| f.as_str()).collect();
            let mut flags = Vec::new();
            if g.hidden {
                flags.push("hidden");
            }
            if g.excluded {
                flags.push("left out");
            }
            println!(
                "  [source {}] {:<6} {:>6} items  {:<40} facets: {:<24} lang: {:<12} {}",
                source(&g.source_id),
                g.content_type.as_str(),
                g.item_count,
                g.name,
                if facets.is_empty() {
                    "-".to_string()
                } else {
                    facets.join(",")
                },
                g.lang.as_deref().unwrap_or("-"),
                flags.join(", ")
            );
        }
    }

    println!();
    println!("== Unmatched groups with a near-miss word");
    let mut stmt = conn.prepare(
        "SELECT c.source_id, c.content_type, c.name, c.item_count FROM categories c
         LEFT JOIN service_groups g ON g.source_id = c.source_id AND g.content_type = c.content_type AND g.category_id = c.category_id
         WHERE g.gid IS NULL AND c.content_type IN ('movie', 'series', 'live')
         ORDER BY c.content_type, c.name",
    )?;
    let mut rows = stmt.query([])?;
    let mut misses = 0;
    while let Some(r) = rows.next()? {
        let name: String = r.get(2)?;
        let lower = name.to_lowercase();
        let Some(word) = NEAR_MISS.iter().find(|w| lower.contains(*w)) else {
            continue;
        };
        let ct: String = r.get(1)?;
        let ct = ct.parse::<ContentType>().map(|c| c.as_str()).unwrap_or("?");
        let source_id: String = r.get(0)?;
        println!(
            "  [source {}] {:<6} {:>6} items  {:<40} (near \"{}\")",
            source(&source_id),
            ct,
            r.get::<_, i64>(3)?,
            name,
            word
        );
        misses += 1;
    }
    println!("{misses} near-miss group(s)");
    Ok(())
}
