//! A test fixture that keeps a `TempDir` beside the app state must declare it
//! last. Struct fields drop in declaration order, and on Windows a folder
//! whose database is still open cannot be removed; `TempDir` ignores that
//! error, so each test left its data dir (`iptv.db`, `logs`) in `%TEMP%`.
//! Checked by scanning every `.rs` file under `crates/`.

use regex::Regex;
use std::path::{Path, PathBuf};

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .map(|e| e.expect("directory entry").path())
        .collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            if !matches!(
                p.file_name().and_then(|n| n.to_str()),
                Some("target" | "gen" | "node_modules")
            ) {
                rust_files(&p, out);
            }
        } else if p.extension().is_some_and(|e| e == "rs") {
            out.push(p);
        }
    }
}

/// `path:line struct Name` for each struct with a `TempDir` field followed by
/// a field of another type.
fn temp_dirs_dropped_first(path: &str, src: &str) -> Vec<String> {
    let opens = Regex::new(r"^(?:pub(?:\([^)]*\))?\s+)?struct\s+(\w+)\b[^;(]*\{$").unwrap();
    let field = Regex::new(r"^(?:pub(?:\([^)]*\))?\s+)?\w+\s*:[^:]").unwrap();
    let mut found = Vec::new();
    // (line of the `struct`, its name, a TempDir field seen so far)
    let mut open: Option<(usize, String, bool)> = None;
    for (i, line) in src.lines().enumerate() {
        let t = line.trim();
        match open.as_mut() {
            None => {
                if let Some(c) = opens.captures(t) {
                    open = Some((i + 1, c[1].to_string(), false));
                }
            }
            Some(_) if t.starts_with('}') => open = None,
            Some((start, name, seen)) => {
                if !field.is_match(t) {
                    continue;
                }
                if t.contains("TempDir") {
                    *seen = true;
                } else if *seen {
                    found.push(format!("{path}:{start} struct {name}"));
                    open = None;
                }
            }
        }
    }
    found
}

#[test]
fn temp_dirs_declared_before_the_state_check_bites() {
    let early = "struct App {\n    _dir: tempfile::TempDir,\n    state: Arc<AppState>,\n}\n";
    assert_eq!(
        temp_dirs_dropped_first("t.rs", early),
        vec!["t.rs:1 struct App".to_string()]
    );
    let last = "pub struct Env {\n    pub state: Arc<AppState>,\n    /// data dir\n    pub dir: TempDir,\n    shots: TempDir,\n}\n";
    assert!(temp_dirs_dropped_first("t.rs", last).is_empty());
}

#[test]
fn temp_dirs_are_the_last_fields_of_their_struct() {
    let crates = Path::new(env!("CARGO_MANIFEST_DIR")).join("..");
    let mut files = Vec::new();
    rust_files(&crates, &mut files);
    let found: Vec<String> = files
        .iter()
        .flat_map(|f| {
            let src = std::fs::read_to_string(f).unwrap();
            let rel = f
                .strip_prefix(&crates)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            temp_dirs_dropped_first(&rel, &src)
        })
        .collect();
    assert!(
        found.is_empty(),
        "move these TempDir fields after every other field so the app state \
         (and its open database) drops first:\n{}",
        found.join("\n")
    );
}
