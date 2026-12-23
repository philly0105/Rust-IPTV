//! Prints what the Streaming page would make of a library: per service,
//! the playlist groups matched to it, its distinct title counts and how
//! many titles the title key could not merge, then every unmatched group
//! whose name comes close to a service name, and last the most common
//! provider decorations still left in display names, so a missed shape or
//! a look-alike shows up before a user sees it.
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
use regex::Regex;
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
        println!(
            "  unmerged: {} title(s) share a folded name with a title of another year or none",
            unmerged(&conn, service)?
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

    leftover_shapes(&conn)?;
    Ok(())
}

/// Distinct titles (all languages, every group) whose folded name another
/// title of the service shares with a different year or with none: a
/// rough count of the copies the title key could not merge.
fn unmerged(conn: &rusqlite::Connection, service: ServiceId) -> CoreResult<i64> {
    Ok(conn.query_row(
        "SELECT COALESCE(sum(n), 0) FROM (
           SELECT count(DISTINCT ryear) AS n FROM service_copies WHERE service = ?1
           GROUP BY kind, fkey HAVING count(DISTINCT ryear) > 1)",
        [i64::from(service.index())],
        |r| r.get(0),
    )?)
}

/// How many of each shape to print.
const TOP_SHAPES: usize = 5;

/// The most common decorations still left in display names over every
/// indexed copy: a leading code before a separator (`XX - `, `XX| `) and a
/// trailing bracketed tag or capitals token. Prints the token text and its
/// count only, never a title.
fn leftover_shapes(conn: &rusqlite::Connection) -> CoreResult<()> {
    let leading = Regex::new(r"^([A-Z0-9+]{1,6}(?:[-_][A-Z0-9+]{1,4})?)\s*(?:-|\||:)\s").unwrap();
    let trailing =
        // A space before the tag: a one-word title is never printed.
        Regex::new(r"\s(\([^)]{1,12}\)|\[[^\]]{1,12}\]|[A-Z0-9+]{2,6})$").unwrap();
    let mut leads: HashMap<String, usize> = HashMap::new();
    let mut tails: HashMap<String, usize> = HashMap::new();
    let mut copies = 0usize;
    let mut stmt = conn.prepare(
        "SELECT i.title FROM service_copies t
         JOIN service_groups g ON g.gid = t.gid
         JOIN items i ON i.source_id = g.source_id AND i.content_type = g.content_type AND i.item_id = t.item_id",
    )?;
    let mut rows = stmt.query([])?;
    while let Some(r) = rows.next()? {
        let title: String = r.get(0)?;
        let display = index::title_name(&title).display;
        copies += 1;
        if let Some(c) = leading.captures(&display) {
            *leads.entry(c[1].to_string()).or_default() += 1;
        }
        if let Some(c) = trailing.captures(&display) {
            *tails.entry(c[1].to_string()).or_default() += 1;
        }
    }
    let top = |m: HashMap<String, usize>| {
        let mut v: Vec<(String, usize)> = m.into_iter().collect();
        v.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        v.truncate(TOP_SHAPES);
        v
    };
    println!();
    println!("== Decorations left in display names ({copies} indexed copies)");
    for (label, shapes) in [
        ("leading tokens", top(leads)),
        ("trailing tags", top(tails)),
    ] {
        if shapes.is_empty() {
            println!("  {label}: none");
            continue;
        }
        let list: Vec<String> = shapes.iter().map(|(s, n)| format!("{s:?} x{n}")).collect();
        println!("  {label}: {}", list.join(", "));
    }
    Ok(())
}
