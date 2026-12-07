//! Rules about who may touch a table, a client or a module in the core crate,
//! checked by scanning the production code of `crates/iptv-core/src`
//! (comments and `#[cfg(test)]` code removed). Each rule has a test that
//! feeds its scan a made-up violation and one that scans the repository.

use regex::Regex;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

// ---------------------------------------------------------------------------
// Reading the source
// ---------------------------------------------------------------------------

/// One string literal of a file.
struct Literal {
    /// Byte offset of the literal's first byte (the quote, or `r` of a raw string).
    start: usize,
    /// Byte offset just past the closing quote (and hashes).
    end: usize,
    /// The text between the quotes, as written.
    body: String,
}

/// One `.rs` file with its test code and comments removed.
struct Source {
    /// Path from the crate root with `/` separators, e.g. `src/http.rs`.
    path: String,
    /// The file with comments and `#[cfg(test)]` items blanked out. Byte
    /// offsets and line breaks match the file.
    text: String,
    /// `text` with string and char literals blanked too: the code alone.
    code: String,
    /// The string literals left in `text`, in file order.
    literals: Vec<Literal>,
    /// Modules declared `#[cfg(test)] mod name;` in this file.
    test_mods: Vec<String>,
}

fn is_ident(b: u8) -> bool {
    b == b'_' || b.is_ascii_alphanumeric() || b >= 0x80
}

/// Number of hashes of a raw string that starts at `i` (`r"`, `r#"`, `br"`...).
fn raw_string_hashes(src: &[u8], i: usize) -> Option<usize> {
    if src[i] != b'r' {
        return None;
    }
    let starts_token = match i.checked_sub(1).map(|p| src[p]) {
        None => true,
        Some(b'b' | b'c') => i < 2 || !is_ident(src[i - 2]),
        Some(p) => !is_ident(p),
    };
    if !starts_token {
        return None;
    }
    let mut j = i + 1;
    while src.get(j) == Some(&b'#') {
        j += 1;
    }
    (src.get(j) == Some(&b'"')).then_some(j - i - 1)
}

/// Blanks comments (keeping line breaks) and marks the bytes of string and
/// char literals. Returns the blanked text, the literal mask and the string
/// literals as `(start, end, body_start, body_end)`.
#[allow(clippy::type_complexity)]
fn lex(src: &[u8]) -> (Vec<u8>, Vec<bool>, Vec<(usize, usize, usize, usize)>) {
    let n = src.len();
    let mut out = src.to_vec();
    let mut lit = vec![false; n];
    let mut strings = Vec::new();
    let blank = |out: &mut [u8], a: usize, b: usize| {
        for x in &mut out[a..b] {
            if *x != b'\n' {
                *x = b' ';
            }
        }
    };
    let mut i = 0;
    while i < n {
        let c = src[i];
        let next = src.get(i + 1).copied();
        if c == b'/' && next == Some(b'/') {
            let end = src[i..]
                .iter()
                .position(|&b| b == b'\n')
                .map_or(n, |p| i + p);
            blank(&mut out, i, end);
            i = end;
        } else if c == b'/' && next == Some(b'*') {
            let mut depth = 0usize;
            let mut j = i;
            while j < n {
                if src[j] == b'/' && src.get(j + 1) == Some(&b'*') {
                    depth += 1;
                    j += 2;
                } else if src[j] == b'*' && src.get(j + 1) == Some(&b'/') {
                    depth -= 1;
                    j += 2;
                    if depth == 0 {
                        break;
                    }
                } else {
                    j += 1;
                }
            }
            let end = j.min(n);
            blank(&mut out, i, end);
            i = end;
        } else if let Some(hashes) = raw_string_hashes(src, i) {
            let body_start = i + hashes + 2;
            let mut j = body_start;
            let body_end = loop {
                if j >= n {
                    break n;
                }
                if src[j] == b'"' && src[j + 1..].iter().take(hashes).all(|&b| b == b'#') {
                    break j;
                }
                j += 1;
            };
            let end = (body_end + 1 + hashes).min(n);
            lit[i..end].fill(true);
            strings.push((i, end, body_start, body_end));
            i = end;
        } else if c == b'"' {
            let mut j = i + 1;
            while j < n && src[j] != b'"' {
                j += if src[j] == b'\\' { 2 } else { 1 };
            }
            let body_end = j.min(n);
            let end = (body_end + 1).min(n);
            lit[i..end].fill(true);
            strings.push((i, end, i + 1, body_end));
            i = end;
        } else if c == b'\'' {
            // A char literal, or a lifetime or label (left as code).
            let end = match next {
                Some(b'\\') => src
                    .get(i + 3..)
                    .and_then(|rest| rest.iter().position(|&b| b == b'\''))
                    .map(|p| i + 3 + p + 1),
                Some(nc) => {
                    let len = match nc {
                        0xF0..=0xFF => 4,
                        0xE0..=0xEF => 3,
                        0xC0..=0xDF => 2,
                        _ => 1,
                    };
                    (src.get(i + 1 + len) == Some(&b'\'')).then_some(i + 2 + len)
                }
                None => None,
            };
            match end {
                Some(e) => {
                    lit[i..e].fill(true);
                    i = e;
                }
                None => i += 1,
            }
        } else {
            i += 1;
        }
    }
    (out, lit, strings)
}

/// End of the item, statement, field or arm that starts at `from` (the
/// bytes after a `#[cfg(test)]`), in code with literals blanked. Generic
/// arguments (`-> Result<A, B>`) are bracketed too, so their commas do not
/// end the item.
fn item_end(code: &[u8], from: usize) -> usize {
    let (mut depth, mut angle) = (0i32, 0i32);
    for (i, &b) in code.iter().enumerate().skip(from) {
        match b {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth < 0 {
                    return i;
                }
                if depth == 0 && b == b'}' {
                    return i + 1;
                }
            }
            b'<' if depth == 0 => angle += 1,
            b'>' if depth == 0 && !matches!(code[i - 1], b'-' | b'=') => angle -= 1,
            b';' if depth == 0 => return i + 1,
            b',' if depth == 0 && angle == 0 => return i + 1,
            _ => {}
        }
    }
    code.len()
}

/// Byte ranges of the comma-separated parts of `s`, split outside brackets.
fn split_top_level(s: &str) -> Vec<std::ops::Range<usize>> {
    let (mut parts, mut depth, mut from) = (Vec::new(), 0i32, 0);
    for (i, b) in s.bytes().enumerate() {
        match b {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            b',' if depth == 0 => {
                parts.push(from..i);
                from = i + 1;
            }
            _ => {}
        }
    }
    parts.push(from..s.len());
    parts
}

/// Index just past the bracket that closes the one at `open`.
fn close_of(code: &[u8], open: usize) -> usize {
    let mut depth = 0i32;
    for (i, &b) in code.iter().enumerate().skip(open) {
        match b {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth == 0 {
                    return i + 1;
                }
            }
            _ => {}
        }
    }
    code.len()
}

fn re(pattern: &str) -> Regex {
    Regex::new(pattern).unwrap_or_else(|e| panic!("bad pattern {pattern}: {e}"))
}

impl Source {
    fn parse(path: &str, src: &str) -> Source {
        let src = src.replace("\r\n", "\n");
        let (mut text, lit, strings) = lex(src.as_bytes());
        let mut code: Vec<u8> = text
            .iter()
            .zip(&lit)
            .map(|(&b, &l)| if l && b != b'\n' { b' ' } else { b })
            .collect();
        let attr = re(r"#\[cfg\(test\)\]");
        let module = re(r"^#\[cfg\(test\)\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+(\w+)\s*;$");
        let mut test_mods = Vec::new();
        let mut removed = Vec::new();
        let mut from = 0;
        loop {
            let s = std::str::from_utf8(&code).expect("blanking keeps UTF-8");
            let Some(m) = attr.find_at(s, from) else {
                break;
            };
            let (start, end) = (m.start(), item_end(&code, m.end()));
            if let Some(c) = module.captures(&s[start..end]) {
                test_mods.push(c[1].to_string());
            }
            for (t, c) in text[start..end].iter_mut().zip(&mut code[start..end]) {
                if *t != b'\n' {
                    *t = b' ';
                    *c = b' ';
                }
            }
            removed.push(start..end);
            from = end;
        }
        let literals = strings
            .into_iter()
            .filter(|(start, ..)| !removed.iter().any(|r| r.contains(start)))
            .map(|(start, end, a, b)| Literal {
                start,
                end,
                body: src[a..b].to_string(),
            })
            .collect();
        Source {
            path: path.to_string(),
            text: String::from_utf8(text).expect("blanking keeps UTF-8"),
            code: String::from_utf8(code).expect("blanking keeps UTF-8"),
            literals,
            test_mods,
        }
    }

    fn line(&self, at: usize) -> usize {
        self.text.as_bytes()[..at]
            .iter()
            .filter(|&&b| b == b'\n')
            .count()
            + 1
    }

    fn at(&self, offset: usize) -> String {
        format!("{}:{}", self.path, self.line(offset))
    }

    /// Function bodies: `(name, start of the body's '{', end past its '}')`.
    fn fn_bodies(&self) -> Vec<(String, usize, usize)> {
        let code = self.code.as_bytes();
        let mut out = Vec::new();
        for c in re(r"\bfn\s+(\w+)").captures_iter(&self.code) {
            let m = c.get(0).expect("whole match");
            let mut depth = 0i32;
            let mut open = None;
            for (i, &b) in code.iter().enumerate().skip(m.end()) {
                match b {
                    b'(' | b'[' => depth += 1,
                    b')' | b']' => depth -= 1,
                    b';' if depth == 0 => break,
                    b'{' if depth == 0 => {
                        open = Some(i);
                        break;
                    }
                    _ => {}
                }
            }
            if let Some(open) = open {
                out.push((c[1].to_string(), open, close_of(code, open)));
            }
        }
        out
    }

    /// `impl` block bodies: `(start of the '{', end past its '}')`.
    fn impl_bodies(&self) -> Vec<(usize, usize)> {
        let code = self.code.as_bytes();
        re(r"(?m)^[ \t]*(?:unsafe\s+)?impl\b")
            .find_iter(&self.code)
            .filter_map(|m| {
                let open = m.end() + self.code[m.end()..].find(['{', ';'])?;
                (code[open] == b'{').then(|| (open, close_of(code, open)))
            })
            .collect()
    }

    /// SQL statements spelled as one literal, plus each `concat!(...)`
    /// invocation with its literal pieces joined (non-literal pieces such as
    /// macro arguments are kept as written): `(offset, statement)`.
    fn statements(&self) -> Vec<(usize, String)> {
        let mut out: Vec<(usize, String)> = self
            .literals
            .iter()
            .map(|l| (l.start, squash(&l.body)))
            .collect();
        let code = self.code.as_bytes();
        for m in re(r"\bconcat!\s*\(").find_iter(&self.code) {
            let open = m.end() - 1;
            let close = close_of(code, open);
            let mut joined = String::new();
            let mut pos = open + 1;
            for l in self
                .literals
                .iter()
                .filter(|l| l.start > open && l.end < close)
            {
                joined.push_str(&self.code[pos..l.start].replace(',', " "));
                joined.push_str(&l.body);
                pos = l.end;
            }
            joined.push_str(&self.code[pos..close - 1].replace(',', " "));
            out.push((m.start(), squash(&joined)));
        }
        out
    }
}

/// SQL text with escaped line breaks and runs of whitespace turned into one
/// space, so patterns can use single spaces.
fn squash(sql: &str) -> String {
    sql.replace("\\\n", " ")
        .replace("\\n", " ")
        .replace("\\r", " ")
        .replace("\\t", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("cannot read {}: {e}", dir.display()))
        .map(|e| e.expect("directory entry").path())
        .collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            rust_files(&p, out);
        } else if p.extension().is_some_and(|e| e == "rs") {
            out.push(p);
        }
    }
}

/// Files a `#[cfg(test)] mod name;` in `parent` compiles only for tests:
/// `name.rs` or `name/mod.rs`, and everything under `name/`.
fn test_module_paths(parent: &str, name: &str) -> [String; 2] {
    let dir = match parent.rsplit_once('/') {
        Some((dir, "mod.rs" | "lib.rs" | "main.rs")) => dir.to_string(),
        _ => parent.trim_end_matches(".rs").to_string(),
    };
    [format!("{dir}/{name}.rs"), format!("{dir}/{name}/")]
}

/// The production `.rs` files of `crates/iptv-core/src`.
fn repo() -> &'static [Source] {
    static FILES: OnceLock<Vec<Source>> = OnceLock::new();
    FILES.get_or_init(|| {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut paths = Vec::new();
        rust_files(&root.join("src"), &mut paths);
        let files: Vec<Source> = paths
            .iter()
            .map(|p| {
                let rel = p
                    .strip_prefix(root)
                    .expect("under the crate")
                    .components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/");
                let src = std::fs::read_to_string(p)
                    .unwrap_or_else(|e| panic!("cannot read {}: {e}", p.display()));
                Source::parse(&rel, &src)
            })
            .collect();
        let test_only: Vec<String> = files
            .iter()
            .flat_map(|f| {
                f.test_mods
                    .iter()
                    .flat_map(|m| test_module_paths(&f.path, m))
            })
            .collect();
        let files: Vec<Source> = files
            .into_iter()
            .filter(|f| {
                !test_only
                    .iter()
                    .any(|t| f.path == *t || (t.ends_with('/') && f.path.starts_with(t.as_str())))
            })
            .collect();
        assert!(files.len() > 100, "only {} source files found", files.len());
        files
    })
}

fn file<'a>(files: &'a [Source], path: &str) -> &'a Source {
    files
        .iter()
        .find(|f| f.path == path)
        .unwrap_or_else(|| panic!("{path} not found"))
}

/// Production SQL literals matching `pattern`, as `path:line`.
fn sql_hits(files: &[Source], pattern: &Regex) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for f in files {
        for l in &f.literals {
            if pattern.is_match(&squash(&l.body)) {
                out.push((f.path.clone(), f.at(l.start)));
            }
        }
    }
    out
}

/// A pattern for SQL that inserts, replaces, updates or deletes rows of `table`.
fn writes(table: &str) -> Regex {
    re(&format!(
        r"(?i)\b(?:(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO|UPDATE(?:\s+OR\s+\w+)?|DELETE\s+FROM)\s+(?:main\.)?{table}\b"
    ))
}

fn outside(hits: Vec<(String, String)>, allowed: &[(&str, &str)]) -> Vec<String> {
    hits.into_iter()
        .filter(|(path, _)| !allowed.iter().any(|(a, _)| a == path))
        .map(|(_, at)| at)
        .collect()
}

fn one(path: &str, src: &str) -> Vec<Source> {
    vec![Source::parse(path, src)]
}

// ---------------------------------------------------------------------------
// The reader itself
// ---------------------------------------------------------------------------

#[test]
fn the_reader_drops_comments_and_test_code_but_keeps_production_literals() {
    let f = Source::parse(
        "src/x.rs",
        "// UPDATE items SET a = 1\r\n/* DELETE FROM items /* nested */ */\r\n\
         fn real() { let _ = (\"UPDATE items SET b = 2\", r#\"a \"quoted\" b\"#, 'x', '\\'', b'\"'); }\r\n\
         fn life<'a>(s: &'a str) -> &'a str { s }\r\n\
         #[cfg(test)]\r\nmod tests { fn t() { let _ = \"DELETE FROM items\"; } }\r\n\
         #[cfg(test)]\r\nmod more;\r\n\
         #[cfg(test)] fn helper() -> Result<(), String> { let _ = \"UPDATE items SET c = 3\"; }\r\n\
         fn after() { let _ = \"INSERT INTO items VALUES (1)\"; }\r\n",
    );
    let bodies: Vec<&str> = f.literals.iter().map(|l| l.body.as_str()).collect();
    assert_eq!(
        bodies,
        [
            "UPDATE items SET b = 2",
            "a \"quoted\" b",
            "INSERT INTO items VALUES (1)"
        ]
    );
    assert_eq!(f.test_mods, ["more"]);
    assert!(!f.text.contains("nested") && !f.text.contains("fn t()"));
    let names: Vec<String> = f.fn_bodies().into_iter().map(|(n, ..)| n).collect();
    assert_eq!(names, ["real", "life", "after"]);
    assert_eq!(f.line(f.literals[2].start), 10);
    assert_eq!(
        test_module_paths("src/downloads/mirrors.rs", "tests"),
        [
            "src/downloads/mirrors/tests.rs",
            "src/downloads/mirrors/tests/"
        ]
    );
}

#[test]
fn the_reader_skips_test_only_module_files() {
    let files = repo();
    assert!(files
        .iter()
        .all(|f| f.path != "src/downloads/mirrors/tests.rs"));
    assert!(files.iter().any(|f| f.path == "src/downloads/mirrors.rs"));
}

// ---------------------------------------------------------------------------
// HTTP clients
// ---------------------------------------------------------------------------

const CLIENT_BUILDERS: [(&str, &str); 1] = [("src/http.rs", "the shared client builder")];

/// Reqwest clients are built only in `crate::http`, so every fetch gets its
/// pooled keep-alive connections, timeouts and address guard (`reqwest::get`
/// builds a throwaway client per call).
fn clients_built_outside_http(files: &[Source]) -> Vec<String> {
    let pattern = re(concat!(
        r"\b(?:Client|ClientBuilder)\s*::\s*(?:new|builder|default)\b",
        r"|\breqwest\s*::\s*(?:blocking\s*::\s*)?get\b",
        r"|\buse\s+reqwest\s*::\s*(?:blocking\s*::\s*)?\{[^}]*\bget\b",
    ));
    let mut out = Vec::new();
    for f in files
        .iter()
        .filter(|f| !CLIENT_BUILDERS.iter().any(|(p, _)| *p == f.path))
    {
        for m in pattern.find_iter(&f.code) {
            out.push(format!("{}: {}", f.at(m.start()), m.as_str()));
        }
    }
    out
}

#[test]
fn reqwest_clients_are_only_built_in_the_http_module_check_bites() {
    let files = one(
        "src/epg/fetch.rs",
        "fn get() { let c = reqwest::Client::builder().build(); let d = MpvClient::new(); }\n\
         fn a() -> reqwest::Client { reqwest::Client::default() }\n\
         fn b() { let c = reqwest::ClientBuilder::new().build(); }\n\
         async fn c() { let _ = reqwest::get(\"http://x\").await; }\n\
         fn d() { let _ = reqwest::blocking::get(\"http://x\"); }\n\
         use reqwest::{header::ACCEPT, get};\n\
         use reqwest::header::{ACCEPT, CONTENT_TYPE};\n\
         fn e(r: reqwest::Response) { let _ = r.headers().get(ACCEPT); let _ = Settings::default(); }\n\
         #[cfg(test)] mod tests { fn t() { reqwest::Client::new(); } }",
    );
    let found = clients_built_outside_http(&files);
    let lines: Vec<&str> = found
        .iter()
        .map(|s| s.split(": ").next().unwrap_or(""))
        .collect();
    assert_eq!(
        lines,
        [
            "src/epg/fetch.rs:1",
            "src/epg/fetch.rs:2",
            "src/epg/fetch.rs:3",
            "src/epg/fetch.rs:4",
            "src/epg/fetch.rs:5",
            "src/epg/fetch.rs:6",
        ],
        "{found:?}"
    );
    let ok = one("src/http.rs", "fn build() { reqwest::Client::builder() }");
    assert!(clients_built_outside_http(&ok).is_empty());
}

#[test]
fn reqwest_clients_are_only_built_in_the_http_module() {
    let found = clients_built_outside_http(repo());
    assert!(
        found.is_empty(),
        "build HTTP clients through crate::http so they share its pool, timeouts and guard:\n{}",
        found.join("\n")
    );
    let http = file(repo(), "src/http.rs");
    assert!(
        http.code.contains("reqwest::Client::builder()"),
        "the scan no longer sees the shared builder"
    );
}

// ---------------------------------------------------------------------------
// The items table
// ---------------------------------------------------------------------------

const ITEMS_WRITERS: [(&str, &str); 3] = [
    (
        "src/catalog/mod.rs",
        "CatalogWriter computes non_english and quality for every row it writes",
    ),
    (
        "src/catalog/language.rs",
        "backfills non_english for rows a language-rule change left pending",
    ),
    (
        "src/catalog/quality.rs",
        "backfills quality for rows stored before it was kept",
    ),
];

/// Only [`ITEMS_WRITERS`] write `items` or rename a category (an UPDATE or
/// upsert that sets `name`, or a REPLACE of the row), because the stored
/// `non_english` and `quality` verdicts do not follow a changed row.
fn items_written_outside_catalog(files: &[Source]) -> Vec<String> {
    let mut hits = sql_hits(files, &writes("items"));
    let replace = re(r"(?i)\b(?:INSERT\s+OR\s+REPLACE|REPLACE)\s+INTO\s+(?:main\.)?categories\b");
    let rename = re(concat!(
        r"(?i)\bUPDATE(?:\s+OR\s+\w+)?\s+(?:main\.)?categories\s+(?:AS\s+\w+\s+)?SET\b(.*)",
        r"|\bINTO\s+(?:main\.)?categories\b.*?\bDO\s+UPDATE\s+SET\b(.*)",
    ));
    let name = re(r"(?i)\bname\s*=|\([^)]*\bname\b[^)]*\)\s*=");
    let set_clause_end = re(r"(?i)\b(?:WHERE|FROM|RETURNING|ON\s+CONFLICT)\b");
    for f in files {
        for l in &f.literals {
            let sql = squash(&l.body);
            let renames = replace.is_match(&sql)
                || rename.captures_iter(&sql).any(|c| {
                    let set = c.get(1).or(c.get(2)).map_or("", |m| m.as_str());
                    let set = set_clause_end.find(set).map_or(set, |m| &set[..m.start()]);
                    name.is_match(set)
                });
            if renames {
                hits.push((f.path.clone(), f.at(l.start)));
            }
        }
    }
    outside(hits, &ITEMS_WRITERS)
}

#[test]
fn only_the_catalog_writers_write_items_check_bites() {
    let files = one(
        "src/channeledit/mod.rs",
        "fn a() { c.execute(\"UPDATE items SET title = ?2 WHERE rowid = ?1\", p); }\n\
         fn b() { c.execute(\"INSERT OR REPLACE INTO items(source_id) VALUES (?1)\", p); }\n\
         fn c() { c.execute(\"DELETE   FROM\n items WHERE source_id = ?1\", p); }\n\
         fn d() { c.execute(\"UPDATE categories SET name = ?3 WHERE category_id = ?2\", p); }\n\
         fn e() { c.execute(\"UPDATE categories SET hidden = 1 WHERE name = ?2\", p); }\n\
         fn f() { c.execute(\"DELETE FROM items_rank WHERE id = ?1\", p); }\n\
         fn g() { c.execute(\"INSERT INTO items_fts(items_fts) VALUES ('rebuild')\", p); }\n\
         fn h() { c.execute(\"insert into categories (source_id, content_type, category_id, name) values (?1, ?2, ?3, ?4)\n\
             on conflict(source_id, content_type, category_id) do update set name = excluded.name\", p); }\n\
         fn i() { c.execute(\"INSERT OR REPLACE INTO categories (source_id, category_id, name) VALUES (?1, ?2, ?3)\", p); }\n\
         fn j() { c.execute(\"REPLACE INTO categories VALUES (?1, ?2, ?3, ?4)\", p); }\n\
         fn k() { c.execute(\"UPDATE categories SET (hidden, name) = (?3, ?4) WHERE category_id = ?2\", p); }\n\
         fn l() { c.execute(\"INSERT INTO categories (source_id, category_id, name, hidden) VALUES (?1, ?2, ?3, 1)\n\
             ON CONFLICT(source_id, category_id) DO UPDATE SET hidden = excluded.hidden WHERE excluded.name = categories.name\", p); }\n\
         fn m() { c.execute(\"INSERT OR IGNORE INTO categories (source_id, category_id, name) VALUES (?1, ?2, ?3)\", p); }",
    );
    let found = items_written_outside_catalog(&files);
    assert_eq!(
        found,
        [
            "src/channeledit/mod.rs:1",
            "src/channeledit/mod.rs:2",
            "src/channeledit/mod.rs:3",
            "src/channeledit/mod.rs:5",
            "src/channeledit/mod.rs:9",
            "src/channeledit/mod.rs:11",
            "src/channeledit/mod.rs:12",
            "src/channeledit/mod.rs:13",
        ]
    );
    let ok = one(
        "src/catalog/language.rs",
        "fn a() { \"UPDATE items SET non_english = 1\" }",
    );
    assert!(items_written_outside_catalog(&ok).is_empty());
}

#[test]
fn only_the_catalog_writers_write_items() {
    let found = items_written_outside_catalog(repo());
    assert!(
        found.is_empty(),
        "only CatalogWriter and the language and quality backfills write items \
         (or rename categories), so non_english and quality stay right:\n{}",
        found.join("\n")
    );
    let seen = sql_hits(repo(), &writes("items"));
    for (path, _) in ITEMS_WRITERS {
        assert!(
            seen.iter().any(|(p, _)| p == path),
            "the scan no longer sees the writes in {path}"
        );
    }
}

// ---------------------------------------------------------------------------
// fts_suspend and the guide catalog stamp
// ---------------------------------------------------------------------------

/// Items written while `fts_suspend` holds skip the search triggers, so the
/// function that lifts a suspension moves the guide catalog stamp, and the one
/// that starts it lifts it itself or in its `impl` block (`CatalogWriter::begin`
/// and `finish`). The SQL must sit in that function, not in a `const`.
fn suspensions_without_stamp(files: &[Source]) -> Vec<String> {
    let start = re(r"(?i)\b(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO\s+fts_suspend\b");
    let lift = re(r"(?i)\bDELETE\s+FROM\s+fts_suspend\b");
    let stamp = re(r"\b(?:touch_catalog_stamp|guide_catalog_stamp)\b");
    let mut out = Vec::new();
    for f in files {
        let impls = f.impl_bodies();
        let bodies = f.fn_bodies();
        for l in &f.literals {
            let sql = squash(&l.body);
            let in_fn = bodies.iter().any(|(_, a, b)| *a < l.start && l.end <= *b);
            if !in_fn && (start.is_match(&sql) || lift.is_match(&sql)) {
                out.push(format!(
                    "{}: fts_suspend SQL outside a function body; write it in the function that runs it",
                    f.at(l.start)
                ));
            }
        }
        for (name, open, close) in bodies {
            let body = &squash(&f.text[open..close]);
            if lift.is_match(body) && !stamp.is_match(body) {
                out.push(format!(
                    "{}: fn {name} lifts fts_suspend without moving the guide catalog stamp",
                    f.at(open)
                ));
            }
            if start.is_match(body) && !lift.is_match(body) {
                let lifted_by_sibling = impls
                    .iter()
                    .filter(|(a, b)| *a < open && close <= *b)
                    .min_by_key(|(a, b)| b - a)
                    .is_some_and(|(a, b)| lift.is_match(&squash(&f.text[*a..*b])));
                if !lifted_by_sibling {
                    out.push(format!(
                        "{}: fn {name} starts an fts_suspend that neither it nor its impl block lifts",
                        f.at(open)
                    ));
                }
            }
        }
    }
    out
}

#[test]
fn whoever_suspends_search_triggers_moves_the_guide_stamp_check_bites() {
    let files = one(
        "src/sources/store.rs",
        "pub fn wipe(tx: &Tx) {\n\
             tx.execute(\"INSERT OR IGNORE INTO fts_suspend (source_id) VALUES (?1)\", p);\n\
             tx.execute(\"DELETE FROM items WHERE source_id = ?1\", p);\n\
             tx.execute(\"DELETE FROM \\\n fts_suspend WHERE source_id = ?1\", p);\n\
         }\n\
         pub fn leak(tx: &Tx) {\n\
             tx.execute(\"INSERT INTO fts_suspend (source_id) VALUES (?1)\", p);\n\
             crate::epg::search::touch_catalog_stamp(tx, id, ct);\n\
         }\n\
         struct W;\n\
         impl W {\n\
             fn begin() { c.execute(\"INSERT OR IGNORE INTO fts_suspend (source_id) VALUES (?1)\", p); }\n\
             fn finish() {\n\
                 c.execute(\"DELETE FROM fts_suspend WHERE source_id = ?1\", p);\n\
                 crate::epg::search::touch_catalog_stamp(c, id, ct);\n\
             }\n\
         }\n\
         const SUSPEND: &str = \"INSERT OR IGNORE INTO fts_suspend (source_id) VALUES (?1)\";\n\
         const LIFT: &str = \"DELETE FROM fts_suspend WHERE source_id = ?1\";\n\
         pub fn hoisted(c: &Connection, id: &str) { c.execute(SUSPEND, [id]); c.execute(LIFT, [id]); }\n\
         const READ: &str = \"SELECT count(*) FROM fts_suspend\";",
    );
    let found = suspensions_without_stamp(&files);
    assert_eq!(found.len(), 4, "{found:?}");
    assert!(
        found[0].starts_with("src/sources/store.rs:19:") && found[0].contains("outside a function"),
        "{found:?}"
    );
    assert!(
        found[1].starts_with("src/sources/store.rs:20:") && found[1].contains("outside a function"),
        "{found:?}"
    );
    assert!(found[2].contains("fn wipe lifts"), "{found:?}");
    assert!(found[3].contains("fn leak starts"), "{found:?}");
}

#[test]
fn whoever_suspends_search_triggers_moves_the_guide_stamp() {
    let found = suspensions_without_stamp(repo());
    assert!(
        found.is_empty(),
        "items written while fts_suspend holds skip the per-row triggers, so the \
         guide's catalog stamp must move where the suspension ends:\n{}",
        found.join("\n")
    );
    let starts = sql_hits(repo(), &re(r"(?i)\bINTO\s+fts_suspend\b"));
    for path in ["src/catalog/mod.rs", "src/sources/store.rs"] {
        assert!(
            starts.iter().any(|(p, _)| p == path),
            "the scan no longer sees fts_suspend in {path}"
        );
    }
}

// ---------------------------------------------------------------------------
// The image cache table
// ---------------------------------------------------------------------------

const IMAGE_CACHE_WRITERS: [(&str, &str); 1] = [(
    "src/imagecache/store.rs",
    "the single writer task: keeps the running total, the background gate and pending rows right",
)];

/// Only the writer task in imagecache/store.rs writes `image_cache` rows.
fn image_cache_written_elsewhere(files: &[Source]) -> Vec<String> {
    outside(
        sql_hits(files, &writes("image_cache")),
        &IMAGE_CACHE_WRITERS,
    )
}

#[test]
fn only_the_image_cache_store_writes_its_table_check_bites() {
    let files = one(
        "src/imagecache/mod.rs",
        "fn a() { c.execute(\"DELETE FROM image_cache WHERE key = ?1\", p); }\n\
         fn b() { c.execute(\"UPDATE image_cache SET last_access = 1\", p); }\n\
         fn c() { c.execute(\"SELECT bytes FROM image_cache\", p); }\n\
         fn d() { c.execute(\"DELETE FROM image_cache_meta\", p); }",
    );
    let found = image_cache_written_elsewhere(&files);
    assert_eq!(
        found,
        ["src/imagecache/mod.rs:1", "src/imagecache/mod.rs:2"]
    );
}

#[test]
fn only_the_image_cache_store_writes_its_table() {
    let found = image_cache_written_elsewhere(repo());
    assert!(
        found.is_empty(),
        "write image_cache rows through the writer task in imagecache/store.rs:\n{}",
        found.join("\n")
    );
    let seen = sql_hits(repo(), &writes("image_cache"));
    assert!(
        seen.iter().any(|(p, _)| p == "src/imagecache/store.rs"),
        "the scan no longer sees the store's writes"
    );
}

// ---------------------------------------------------------------------------
// The settings row
// ---------------------------------------------------------------------------

const SETTINGS_WRITERS: [(&str, &str); 1] = [(
    "src/settings/mod.rs",
    "settings::update and settings::modify validate and persist the whole document",
)];

/// Only the settings module writes the settings row; other code goes through
/// `settings::update` or `settings::modify`.
fn settings_written_elsewhere(files: &[Source]) -> Vec<String> {
    outside(sql_hits(files, &writes("settings")), &SETTINGS_WRITERS)
}

#[test]
fn only_the_settings_module_writes_settings_check_bites() {
    let files = one(
        "src/backup/import.rs",
        "fn a() { c.execute(\"INSERT INTO settings(id, json) VALUES (1, ?1)\", p); }\n\
         fn b() { c.execute(\"UPDATE settings SET json = ?1 WHERE id = 1\", p); }\n\
         fn c() { c.execute(\"SELECT json FROM settings WHERE id = 1\", p); }\n\
         fn d() { c.execute(\"UPDATE settings_meta SET x = 1\", p); }",
    );
    let found = settings_written_elsewhere(&files);
    assert_eq!(found, ["src/backup/import.rs:1", "src/backup/import.rs:2"]);
}

#[test]
fn only_the_settings_module_writes_settings() {
    let found = settings_written_elsewhere(repo());
    assert!(
        found.is_empty(),
        "go through settings::update or settings::modify instead of writing the settings row:\n{}",
        found.join("\n")
    );
    let seen = sql_hits(repo(), &writes("settings"));
    assert!(
        seen.iter().any(|(p, _)| p == "src/settings/mod.rs"),
        "the scan no longer sees the settings module's write"
    );
}

/// The paths a `use` tree imports, one per name, with brace groups
/// expanded: `crate::{events, settings::{self, save}}` gives `crate::events`,
/// `crate::settings::self` and `crate::settings::save`.
fn use_paths(tree: &str) -> Vec<String> {
    let Some(open) = tree.find('{') else {
        return vec![tree.to_string()];
    };
    let close = close_of(tree.as_bytes(), open);
    let (prefix, inner) = (&tree[..open], &tree[open + 1..close - 1]);
    split_top_level(inner)
        .into_iter()
        .flat_map(|r| use_paths(&format!("{prefix}{}", &inner[r])))
        .collect()
}

/// Whether an imported path lets `settings::save` be called under a name
/// without `settings::` in front: `save` itself (renamed or not), a
/// `settings::*` glob, or the settings module renamed with `as`.
fn hides_settings_save(path: &str) -> bool {
    let segments: Vec<Vec<&str>> = path
        .split("::")
        .map(|s| s.split_whitespace().collect())
        .collect();
    (0..segments.len()).any(|i| {
        let next = segments.get(i + 1).map_or(&[][..], |s| &s[..]);
        match segments[i][..] {
            ["settings"] => matches!(next, ["save" | "*", ..] | ["self", "as", ..]),
            ["settings", "as", ..] => true,
            _ => false,
        }
    })
}

/// Code outside the settings module never calls `settings::save`: it
/// replaces the whole document, and a document copied before the writer
/// lock is held undoes a `settings.update` that landed in between. Modules
/// use `settings::modify`, which edits the settings under the lock. `save`
/// stays `pub` for the integration tests, so the compiler cannot stop an
/// import such as `use crate::settings::{self, save};` that makes the call
/// read `save(...)`; imports are checked too.
fn whole_settings_saved_elsewhere(files: &[Source]) -> Vec<String> {
    let save = re(r"\bsettings\s*::\s*save\b");
    let import = re(r"\buse\b([^;]*);");
    let mut out = Vec::new();
    for f in files
        .iter()
        .filter(|f| !f.path.starts_with("src/settings/"))
    {
        let mut hits: Vec<usize> = save.find_iter(&f.code).map(|m| m.start()).collect();
        for c in import.captures_iter(&f.code) {
            let tree = &c[1];
            // A spelled-out `settings::save` in the import is already a hit.
            if !save.is_match(tree) && use_paths(tree).iter().any(|p| hides_settings_save(p)) {
                hits.push(c.get(0).expect("whole match").start());
            }
        }
        hits.sort_unstable();
        out.extend(hits.into_iter().map(|at| f.at(at)));
    }
    out
}

#[test]
fn only_the_settings_module_saves_the_whole_settings_document_check_bites() {
    let files = [
        Source::parse(
            "src/downloads/mod.rs",
            "async fn a(s: &AppState) { let mut n = s.settings_snapshot(); n.downloads_dir = None; crate::settings::save(s, n).await; }\n\
             use crate::settings::save;\n\
             use crate::settings::{self, save};\n\
             use crate::{events, settings::{modify, save as replace_all}};\n\
             use crate::settings::*;\n\
             use crate::settings as cfg;\n\
             pub(crate) use crate::settings::{self as cfg, modify};\n\
             async fn d(s: &AppState, n: Settings) { settings :: save(s, n).await; }\n\
             use crate::settings::{\n\
                 modify,\n\
                 save,\n\
             };\n\
             async fn b(s: &AppState) { crate::settings::modify(s, |n| n.downloads_dir = None).await; }\n\
             use crate::settings::{self, modify};\n\
             use crate::{events, settings};\n\
             use crate::settings::modify as change;\n\
             use crate::downloads::{save, settings_dir};\n\
             // settings::save(s, n)\n\
             // use crate::settings::*;\n\
             fn c() { let _ = \"settings::save\"; let _ = \"use crate::settings::{self, save};\"; }",
        ),
        Source::parse(
            "src/settings/mod.rs",
            "pub async fn save(state: &AppState, next: Settings) { crate::settings::save(state, next).await }",
        ),
    ];
    let found = whole_settings_saved_elsewhere(&files);
    assert_eq!(
        found,
        [
            "src/downloads/mod.rs:1",
            "src/downloads/mod.rs:2",
            "src/downloads/mod.rs:3",
            "src/downloads/mod.rs:4",
            "src/downloads/mod.rs:5",
            "src/downloads/mod.rs:6",
            "src/downloads/mod.rs:7",
            "src/downloads/mod.rs:8",
            "src/downloads/mod.rs:9",
        ]
    );
}

#[test]
fn only_the_settings_module_saves_the_whole_settings_document() {
    let found = whole_settings_saved_elsewhere(repo());
    assert!(
        found.is_empty(),
        "change settings fields with settings::modify, which reads the settings under the writer lock:\n{}",
        found.join("\n")
    );
    assert!(
        re(r"\bsettings::modify\b").is_match(&file(repo(), "src/downloads/mod.rs").code),
        "the scan no longer sees downloads.setDir's settings write"
    );
}

// ---------------------------------------------------------------------------
// Per-source app_state rows
// ---------------------------------------------------------------------------

/// Files whose `app_state` inserts write only global keys, which no source owns.
const APP_STATE_GLOBAL_WRITERS: [(&str, &str); 4] = [
    (
        "src/downloads/store.rs",
        "the download queue order (downloads_queue) covers every source",
    ),
    (
        "src/epg/search.rs",
        "the guide search index marker, longest title and catalog stamp cover the whole guide",
    ),
    (
        "src/remote/mod.rs",
        "the remote's chosen source (remote_source) and the paired devices are app-wide",
    ),
    (
        "src/settings/mod.rs",
        "the window position and size (window_state)",
    ),
];

/// A pattern for SQL that inserts or replaces `app_state` rows. UPDATE and
/// DELETE are left out: neither can bring back a row a removal dropped.
fn inserts_app_state() -> Regex {
    re(r"(?i)\b(?:INSERT(?:\s+OR\s+\w+)?|REPLACE)\s+INTO\s+(?:main\.)?app_state\b")
}

/// `app_state` inserts outside [`APP_STATE_GLOBAL_WRITERS`] whose statement
/// does not check that the key's source exists. `sources.remove` drops a
/// source's keys in one transaction; a writer already running when it
/// started (a portal handshake, a connection-limit probe, a download's
/// fingerprint) commits afterwards and writes its key back for a source
/// that is gone, unless the check is in the same statement. The check counts
/// only before `ON CONFLICT`: a check on the update branch alone still lets
/// the insert branch bring a dropped key back.
fn unguarded_app_state_upserts(files: &[Source]) -> Vec<String> {
    let inserts = inserts_app_state();
    let guard = re(r"(?i)\bFROM\s+sources\s+WHERE\s+id\s*=\s*\?\d+");
    let inverted = re(r"(?i)\bNOT\s+EXISTS\s*\(\s*SELECT\s+1\s+FROM\s+sources\b");
    let on_conflict = re(r"(?i)\bON\s+CONFLICT\b");
    let mut out = Vec::new();
    for f in files {
        if APP_STATE_GLOBAL_WRITERS.iter().any(|(p, _)| *p == f.path) {
            continue;
        }
        for l in &f.literals {
            let sql = squash(&l.body);
            let head = on_conflict.split(&sql).next().unwrap_or_default();
            if inserts.is_match(&sql) && (!guard.is_match(head) || inverted.is_match(head)) {
                out.push(f.at(l.start));
            }
        }
    }
    out
}

#[test]
fn per_source_app_state_upserts_check_the_source_check_bites() {
    let files = one(
        "src/stalker/session.rs",
        "fn a() { c.execute(\"INSERT INTO app_state (key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value\", p); }\n\
         fn b() { c.execute(\"INSERT INTO app_state(key, value, updated_at) SELECT ?1, ?2, CURRENT_TIMESTAMP WHERE EXISTS (SELECT 1 FROM sources WHERE id = ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value\", p); }\n\
         fn c() { c.execute(\"INSERT OR REPLACE INTO app_state(key, value) VALUES (?1, ?2)\", p); }\n\
         fn d() { c.execute(\"DELETE FROM app_state WHERE key = ?1\", p); }\n\
         fn e() { c.execute(\"INSERT INTO app_state(key, value, updated_at) VALUES (?1, ?2, CURRENT_TIMESTAMP) ON CONFLICT(key) DO UPDATE SET value = excluded.value WHERE EXISTS (SELECT 1 FROM sources WHERE id = ?3)\", p); }\n\
         fn f() { c.execute(\"INSERT INTO app_state(key, value, updated_at) SELECT ?1, ?2, CURRENT_TIMESTAMP WHERE NOT EXISTS (SELECT 1 FROM sources WHERE id = ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value\", p); }\n\
         fn g() { c.execute(\"INSERT INTO app_state(key, value, updated_at) SELECT ?1, ?2, CURRENT_TIMESTAMP FROM sources WHERE id = ?3 ON CONFLICT(key) DO UPDATE SET value = excluded.value\", p); }",
    );
    assert_eq!(
        unguarded_app_state_upserts(&files),
        [
            "src/stalker/session.rs:1",
            "src/stalker/session.rs:3",
            "src/stalker/session.rs:5",
            "src/stalker/session.rs:6"
        ]
    );
    let global = one(
        "src/settings/mod.rs",
        "fn a() { c.execute(\"INSERT INTO app_state(key, value) VALUES (?1, ?2)\", p); }",
    );
    assert!(unguarded_app_state_upserts(&global).is_empty());
}

#[test]
fn per_source_app_state_upserts_check_the_source() {
    let found = unguarded_app_state_upserts(repo());
    assert!(
        found.is_empty(),
        "check that the source exists in the same statement that writes its app_state key, \
         as xtream::meta::store_meta does (INSERT ... SELECT ... WHERE EXISTS (SELECT 1 FROM \
         sources WHERE id = ?n)), or a write that finishes after a removal brings the key back:\n{}",
        found.join("\n")
    );
    let seen = sql_hits(repo(), &inserts_app_state());
    for (path, _) in &APP_STATE_GLOBAL_WRITERS {
        assert!(
            seen.iter().any(|(p, _)| p == path),
            "{path} no longer writes app_state; drop its exemption"
        );
    }
    assert!(
        seen.iter().any(|(p, _)| p == "src/xtream/meta.rs"),
        "the scan no longer sees xtream::meta::store_meta"
    );
}

// ---------------------------------------------------------------------------
// Stored playlist text
// ---------------------------------------------------------------------------

const M3U_RAW_READERS: [(&str, &str); 1] = [(
    "src/m3u/importer.rs",
    "stored_text, which falls back to the on-disk copy when raw is empty, and the text-origin import",
)];

/// Each SELECT of `sql`: `(select list, rest)`, where the select list runs
/// to the SELECT's own FROM and `rest` is the rest of that SELECT (its FROM,
/// joins and clauses) with nested brackets left out.
fn selects(sql: &str) -> Vec<(&str, String)> {
    let b = sql.as_bytes();
    let keyword_at = |i: usize, word: &str| {
        sql.is_char_boundary(i)
            && sql[i..]
                .get(..word.len())
                .is_some_and(|w| w.eq_ignore_ascii_case(word))
            && (i == 0 || !is_ident(b[i - 1]))
            && b.get(i + word.len()).is_none_or(|&c| !is_ident(c))
    };
    let mut out = Vec::new();
    for m in re(r"(?i)\bSELECT\b").find_iter(sql) {
        let mut depth = 0i32;
        let mut list_end = None;
        let mut stop = sql.len();
        let mut rest = String::new();
        for (i, &c) in b.iter().enumerate().skip(m.end()) {
            match c {
                b'(' => depth += 1,
                b')' if depth == 0 => {
                    stop = i;
                    break;
                }
                b')' => depth -= 1,
                _ => {}
            }
            if depth == 0 && list_end.is_none() && keyword_at(i, "FROM") {
                list_end = Some(i);
            }
            if depth == 0 && list_end.is_some() && c != b')' {
                rest.push(c as char);
            }
        }
        out.push((&sql[m.end()..list_end.unwrap_or(stop)], rest));
    }
    out
}

/// Readers of a source's playlist text go through `m3u::stored_text`, because
/// large playlists store `m3u_raw.raw = ''`: only [`M3U_RAW_READERS`] select
/// `raw`, `*` or `alias.*` from `m3u_raw`.
fn raw_playlist_read_elsewhere(files: &[Source]) -> Vec<String> {
    let table = re(r"(?i)(?:\bFROM|\bJOIN|,)\s*(?:main\.)?m3u_raw\b");
    let alias = re(r"(?i)\bm3u_raw(?:\s+AS)?\s+(\w+)");
    let raw = re(r"(?i)\braw\b");
    let star = re(r"(?i)^(?:(?:DISTINCT|ALL)\s+)?(?:(\w+)\s*\.\s*)?\*$");
    let mut hits = Vec::new();
    for f in files {
        for l in &f.literals {
            let sql = squash(&l.body);
            if !table.is_match(&sql) {
                continue;
            }
            let mut names = vec!["m3u_raw".to_string()];
            names.extend(alias.captures_iter(&sql).map(|c| c[1].to_ascii_lowercase()));
            let reads_raw = selects(&sql).iter().any(|(list, rest)| {
                raw.is_match(list)
                    || split_top_level(list).into_iter().any(|item| {
                        star.captures(list[item].trim())
                            .is_some_and(|c| match c.get(1) {
                                None => table.is_match(rest),
                                Some(t) => names.contains(&t.as_str().to_ascii_lowercase()),
                            })
                    })
            });
            if reads_raw {
                hits.push((f.path.clone(), f.at(l.start)));
            }
        }
    }
    outside(hits, &M3U_RAW_READERS)
}

#[test]
fn only_stored_text_reads_the_raw_playlist_column_check_bites() {
    let files = one(
        "src/backup/export.rs",
        "fn a() { c.query_row(\"SELECT raw FROM main.m3u_raw WHERE source_id = ?1\", p, f); }\n\
         fn b() { c.query_row(\"SELECT s.id, r.raw FROM sources s JOIN m3u_raw r ON r.source_id = s.id\", p, f); }\n\
         fn c() { c.query_row(\"SELECT sha256 FROM m3u_raw WHERE source_id = ?1\", p, f); }\n\
         fn d() { c.query_row(\"SELECT s.id FROM sources s JOIN m3u_raw r ON r.source_id = s.id\", p, f); }\n\
         pub const ZZ_RAW_ALL: &str = \"SELECT * FROM m3u_raw WHERE source_id = ?1\";\n\
         fn e() { c.query_row(\"SELECT s.name, r.* FROM sources AS s JOIN m3u_raw AS r ON r.source_id = s.id\", p, f); }\n\
         fn g() { c.query_row(\"SELECT DISTINCT m3u_raw.* FROM sources s, m3u_raw WHERE m3u_raw.source_id = s.id\", p, f); }\n\
         fn h() { c.query_row(\"SELECT (SELECT count(*) FROM sources), raw FROM m3u_raw\", p, f); }\n\
         fn i() { c.query_row(\"SELECT count(*) FROM m3u_raw\", p, f); }\n\
         fn j() { c.query_row(\"SELECT * FROM sources WHERE id IN (SELECT source_id FROM m3u_raw)\", p, f); }\n\
         fn k() { c.query_row(\"SELECT s.* FROM sources s JOIN m3u_raw r ON r.source_id = s.id\", p, f); }\n\
         fn l() { c.query_row(\"SELECT length(r.sha256) * 2 FROM m3u_raw r\", p, f); }",
    );
    let found = raw_playlist_read_elsewhere(&files);
    assert_eq!(
        found,
        [
            "src/backup/export.rs:1",
            "src/backup/export.rs:2",
            "src/backup/export.rs:5",
            "src/backup/export.rs:6",
            "src/backup/export.rs:7",
            "src/backup/export.rs:8",
        ]
    );
}

#[test]
fn only_stored_text_reads_the_raw_playlist_column() {
    let found = raw_playlist_read_elsewhere(repo());
    assert!(
        found.is_empty(),
        "read a source's playlist text with m3u::stored_text: large playlists store raw = '':\n{}",
        found.join("\n")
    );
    let importer = file(repo(), "src/m3u/importer.rs");
    assert!(
        !raw_playlist_read_elsewhere(std::slice::from_ref(&Source::parse(
            "src/x.rs",
            &importer.text
        )))
        .is_empty(),
        "the scan no longer sees stored_text's read"
    );
}

// ---------------------------------------------------------------------------
// The guide title index
// ---------------------------------------------------------------------------

/// Format strings (`format!`, `write!`, ...) of `f` with each placeholder
/// whose argument is the guide title index written as `epg_programs_fts`:
/// `(offset of the literal, text)`. An argument is the index when it calls
/// `fts()` (`set.fts()`), is named `fts`, or is a local that the enclosing
/// function binds to a `fts()` call.
fn index_format_strings(f: &Source) -> Vec<(usize, String)> {
    let fts_call = re(r"\bfts\s*\(");
    let ident = re(r"^&?\s*(\w+)$");
    let named_arg = re(r"(?s)^\s*(\w+)\s*=([^=].*)$");
    let binding = re(r"\blet\s+(?:mut\s+)?(\w+)\s*(?::[^=;]*)?=([^;]*);");
    let placeholder = re(r"\{\{|\}\}|\{([^{}:]*)(?::[^{}]*)?\}");
    let code = f.code.as_bytes();
    let bodies = f.fn_bodies();
    let mut out = Vec::new();
    let call = re(r"\b(?:format|format_args|write|writeln)!\s*\(");
    for m in call.find_iter(&f.code) {
        let open = m.end();
        let close = close_of(code, open - 1).saturating_sub(1).max(open);
        let args: Vec<(usize, usize)> = split_top_level(&f.code[open..close])
            .into_iter()
            .map(|r| (open + r.start, open + r.end))
            .collect();
        let Some((k, lit)) = args.iter().enumerate().find_map(|(k, &(a, b))| {
            let lit = f.literals.iter().find(|l| a <= l.start && l.end <= b)?;
            f.code[a..b].trim().is_empty().then_some((k, lit))
        }) else {
            continue;
        };
        let scope = bodies
            .iter()
            .filter(|(_, a, b)| *a < m.start() && m.start() < *b)
            .min_by_key(|(_, a, b)| b - a)
            .map_or("", |(_, a, b)| &f.code[*a..*b]);
        let is_index = |expr: &str| {
            let expr = expr.trim();
            fts_call.is_match(expr)
                || ident.captures(expr).is_some_and(|c| {
                    &c[1] == "fts"
                        || binding
                            .captures_iter(scope)
                            .any(|b| b[1] == c[1] && fts_call.is_match(&b[2]))
                })
        };
        let mut positional = Vec::new();
        let mut named = Vec::new();
        for &(a, b) in &args[k + 1..] {
            let arg = &f.code[a..b];
            match named_arg.captures(arg) {
                Some(c) => named.push((c[1].to_string(), c[2].to_string())),
                None => positional.push(arg.to_string()),
            }
        }
        let mut next = 0;
        let text = placeholder.replace_all(&lit.body, |c: &regex::Captures| {
            let Some(spec) = c.get(1).map(|s| s.as_str().trim()) else {
                return c[0].to_string();
            };
            let expr = if spec.is_empty() {
                next += 1;
                positional.get(next - 1).cloned()
            } else if let Ok(n) = spec.parse::<usize>() {
                positional.get(n).cloned()
            } else {
                let arg = named.iter().find(|(n, _)| n == spec);
                Some(arg.map_or(spec.to_string(), |(_, e)| e.clone()))
            };
            if expr.is_some_and(|e| is_index(&e)) {
                "epg_programs_fts".to_string()
            } else {
                c[0].to_string()
            }
        });
        out.push((lit.start, text.into_owned()));
    }
    out
}

/// The guide title index (`epg_programs_fts`, `_b`) is only queried with
/// MATCH and rowids: its rowids are search-row ids and it keeps no column
/// sizes, so no `bm25`, `highlight`, `snippet`, `rank` or column reads. Scope:
/// files that name the index, use `IndexSet` or call `.fts()`.
fn guide_index_misuse(files: &[Source]) -> Vec<String> {
    let ranking = re(r"(?i)\b(?:bm25|highlight|snippet)\s*\(|\brank\b");
    let index = r"(?:epg_programs_fts\w*|\{fts\}|\$fts\b)";
    let alias = re(&format!(r"(?i){index}(?:\s+AS)?\s+(\w+)"));
    let select = re(r"(?i)\bSELECT\b(.*?)\bFROM\s+([\w.{}$]+)");
    let is_index = re(&format!(r"(?i)^{index}$"));
    let column = re(r"(?i)\btitle\b|(?:^|[\s,])\*");
    let fts_method = re(r"\.\s*fts\s*\(\s*\)");
    let mut out = Vec::new();
    for f in files {
        let in_scope = f
            .literals
            .iter()
            .any(|l| l.body.contains("epg_programs_fts"))
            || f.code.contains("IndexSet")
            || fts_method.is_match(&f.code);
        if !in_scope {
            continue;
        }
        let formatted = index_format_strings(f);
        for (at, sql) in f.statements() {
            let sql = formatted
                .iter()
                .find(|(start, _)| *start == at)
                .map_or(sql, |(_, text)| squash(text));
            let mut bad = Vec::new();
            if let Some(m) = ranking.find(&sql) {
                bad.push(m.as_str().to_string());
            }
            let mut sources = vec![index.to_string()];
            sources.extend(alias.captures_iter(&sql).map(|a| format!(r"\b{}", &a[1])));
            let read = re(&format!(r"(?i)(?:{})\s*\.\s*(\w+|\*)", sources.join("|")));
            for c in read.captures_iter(&sql) {
                if !c[1].eq_ignore_ascii_case("rowid") {
                    bad.push(c[0].to_string());
                }
            }
            for c in select.captures_iter(&sql) {
                if is_index.is_match(&c[2]) && column.is_match(&c[1]) {
                    bad.push(c[0].to_string());
                }
            }
            if !bad.is_empty() {
                out.push(format!("{}: {}", f.at(at), bad.join(", ")));
            }
        }
    }
    out
}

#[test]
fn the_guide_title_index_is_only_matched_by_rowid_check_bites() {
    let files = one(
        "src/epg/search.rs",
        "macro_rules! fts_sql {\n\
             ($fts:literal, $rows:literal) => {\n\
                 concat!(\"SELECT p.id, f.title FROM \", $fts, \" f CROSS JOIN \", $rows,\n\
                     \" p ON p.id = f.rowid WHERE \", $fts, \" MATCH ?1\")\n\
             };\n\
         }\n\
         fn a() { c.prepare(\"SELECT rowid FROM epg_programs_fts WHERE epg_programs_fts MATCH ?1 ORDER BY bm25(epg_programs_fts)\"); }\n\
         fn b() { c.prepare(&format!(\"SELECT title FROM {fts} WHERE {fts} MATCH ?1\")); }\n\
         fn c() { c.prepare(\"SELECT rowid FROM epg_programs_fts_b WHERE epg_programs_fts_b MATCH ?1 ORDER BY rank\"); }\n\
         fn d() { c.prepare(\"SELECT rowid FROM epg_programs_fts WHERE epg_programs_fts MATCH ?1\"); }\n\
         fn e() { c.prepare(\"INSERT INTO epg_programs_fts(rowid, title) SELECT rowid, title FROM sorted\"); }\n\
         fn g(set: IndexSet) { c.prepare(&format!(\"SELECT title FROM {} WHERE {} MATCH ?1\", set.fts(), set.fts())); }\n\
         fn h(set: IndexSet) {\n\
             let index = set.fts();\n\
             c.prepare(&format!(\"SELECT f.title FROM {index} f WHERE {index} MATCH ?1\"));\n\
         }\n\
         fn i(set: IndexSet) { c.prepare(&format!(\"SELECT {1}.title FROM {0}, {1} WHERE {1} MATCH ?1\", set.rows(), set.fts())); }\n\
         fn j(set: IndexSet) { c.prepare(&format!(\"SELECT title FROM {t} WHERE {t} MATCH ?1\", t = set.fts())); }\n\
         fn k(set: IndexSet) {\n\
             let rows = set.rows();\n\
             c.prepare(&format!(\"SELECT p.title, p.start FROM {rows} p WHERE p.id IN (SELECT rowid FROM {} WHERE {} MATCH ?1)\", set.fts(), set.fts()));\n\
             c.prepare(&format!(\"INSERT INTO {}(rowid, title) SELECT rowid, title FROM temp.sorted\", set.fts()));\n\
             c.prepare(&format!(\"SELECT 1 FROM {} LIMIT 1\", set.rows()));\n\
         }",
    );
    let found = guide_index_misuse(&files);
    let lines: Vec<&str> = found
        .iter()
        .map(|s| s.split(": ").next().unwrap_or(""))
        .collect();
    assert_eq!(
        lines,
        [
            "src/epg/search.rs:7",
            "src/epg/search.rs:8",
            "src/epg/search.rs:9",
            "src/epg/search.rs:12",
            "src/epg/search.rs:15",
            "src/epg/search.rs:17",
            "src/epg/search.rs:18",
            "src/epg/search.rs:3",
        ],
        "{found:?}"
    );
    assert!(found[0].contains("bm25("), "{found:?}");
    assert!(found[2].contains("rank"), "{found:?}");
    assert!(found[4].contains("f.title"), "{found:?}");
    assert!(found[5].contains("epg_programs_fts.title"), "{found:?}");
    assert!(found[7].contains("f.title"), "{found:?}");
    // Outside the scope (no guide index named), `rank` belongs to another index.
    let other = one(
        "src/catalog/mod.rs",
        "fn a() { \"SELECT items_fts.rank FROM items_fts\" }",
    );
    assert!(guide_index_misuse(&other).is_empty());
}

#[test]
fn the_guide_title_index_is_only_matched_by_rowid() {
    let found = guide_index_misuse(repo());
    assert!(
        found.is_empty(),
        "query epg_programs_fts with MATCH and rowids only: its rowids are search-row \
         ids and it keeps no column sizes:\n{}",
        found.join("\n")
    );
    let search = file(repo(), "src/epg/search.rs");
    assert!(
        search
            .statements()
            .iter()
            .any(|(_, s)| s.contains("$fts f CROSS JOIN")),
        "the scan no longer sees the search statement built by fts_sql!"
    );
    assert!(
        index_format_strings(search)
            .iter()
            .any(|(_, s)| s.contains("INSERT INTO epg_programs_fts(rowid, title)")),
        "the scan no longer sees set.fts() formatted into copy_titles_sql"
    );
}

// ---------------------------------------------------------------------------
// Guide readers and their feeds
// ---------------------------------------------------------------------------

/// The table's bookkeeping reads disabled and staging rows on purpose, so
/// only its joins with other tables are checked.
const EPG_SOURCES_OWNER: &str = "src/epg/store.rs";

/// Guide readers that join every feed on purpose: `(file, statement text, reason)`.
const ALL_FEED_READERS: [(&str, &str, &str); 1] = [(
    "src/epg/search.rs",
    "CREATE TEMP TABLE epg_search_sorted",
    "the index build sorts every feed's programmes; searches keep only the enabled, non-staging feeds' rows",
)];

/// Every read of `epg_sources` (FROM, JOIN or a comma join) filters
/// `enabled = 1` and `origin <>` the staging origin, so disabled or staged
/// feeds never leak into guide reads.
fn guide_reads_without_feed_filter(files: &[Source]) -> Vec<String> {
    let reads = re(r"(?i)(\bDELETE\s+)?(?:\bFROM|\bJOIN|,)\s*epg_sources\b");
    let joins = re(concat!(
        r"(?i)(?:\bJOIN|,)\s*epg_sources\b",
        r"|\bepg_sources(?:\s+(?:AS\s+)?\w+)?\s*",
        r"(?:,|(?:(?:LEFT|RIGHT|FULL|INNER|CROSS|NATURAL|OUTER)\s+)*JOIN\b)",
    ));
    let enabled = re(r"(?i)\benabled\s*=\s*1\b");
    let live = re(r"(?i)\borigin\s*<>");
    let mut out = Vec::new();
    for f in files {
        for l in &f.literals {
            let sql = squash(&l.body);
            let is_read = if f.path == EPG_SOURCES_OWNER {
                joins.is_match(&sql)
            } else {
                reads.captures_iter(&sql).any(|c| c.get(1).is_none())
            };
            if !is_read || (enabled.is_match(&sql) && live.is_match(&sql)) {
                continue;
            }
            let excepted = ALL_FEED_READERS
                .iter()
                .any(|(path, text, _)| f.path == *path && sql.contains(text));
            if !excepted {
                out.push(f.at(l.start));
            }
        }
    }
    out
}

#[test]
fn guide_readers_skip_disabled_and_staged_feeds_check_bites() {
    let files = one(
        "src/epg/query.rs",
        "const A: &str = \"SELECT c.id FROM epg_channels c JOIN epg_sources s ON s.url = c.epg_url WHERE s.enabled = 1\";\n\
         const B: &str = \"SELECT url FROM epg_sources WHERE origin <> ?1\";\n\
         const C: &str = \"SELECT s.url FROM epg_sources s\n     WHERE s.enabled = 1 AND s.origin <> ?5\";\n\
         const D: &str = \"DELETE FROM epg_sources WHERE url = ?1\";\n\
         const E: &str = \"CREATE TEMP TABLE epg_search_sorted AS SELECT p.rowid FROM epg_programs p JOIN epg_sources s ON s.url = p.epg_url\";\n\
         const F: &str = \"SELECT p.title FROM epg_programs p, epg_sources s WHERE s.url = p.epg_url AND p.channel_id = ?1\";\n\
         const G: &str = \"SELECT p.title FROM epg_programs p,epg_sources s WHERE s.url = p.epg_url AND s.enabled = 1 AND s.origin <> ?2\";",
    );
    let found = guide_reads_without_feed_filter(&files);
    assert_eq!(
        found,
        [
            "src/epg/query.rs:1",
            "src/epg/query.rs:2",
            "src/epg/query.rs:6",
            "src/epg/query.rs:7",
        ]
    );
    let owner = one(
        EPG_SOURCES_OWNER,
        "const A: &str = \"SELECT url FROM epg_sources WHERE origin = ?1\";\n\
         const B: &str = \"UPDATE epg_sources SET status = 'idle', error = NULL WHERE origin <> ?1\";\n\
         const C: &str = \"SELECT p.title FROM epg_programs p JOIN epg_sources s ON s.url = p.epg_url\";\n\
         const D: &str = \"SELECT p.title FROM epg_sources s, epg_programs p WHERE s.url = p.epg_url\";\n\
         const E: &str = \"SELECT c.id FROM epg_sources AS s JOIN epg_channels c ON c.epg_url = s.url WHERE s.origin <> ?1\";\n\
         const F: &str = \"SELECT s.url FROM epg_sources s LEFT OUTER JOIN epg_programs p ON p.epg_url = s.url\";",
    );
    assert_eq!(
        guide_reads_without_feed_filter(&owner),
        [
            "src/epg/store.rs:3",
            "src/epg/store.rs:4",
            "src/epg/store.rs:5",
            "src/epg/store.rs:6"
        ]
    );
}

#[test]
fn guide_readers_skip_disabled_and_staged_feeds() {
    let found = guide_reads_without_feed_filter(repo());
    assert!(
        found.is_empty(),
        "every guide read that joins epg_sources filters enabled = 1 AND origin <> STAGING_ORIGIN, \
         so staged or disabled feeds never leak into reads:\n{}",
        found.join("\n")
    );
    let reads = sql_hits(repo(), &re(r"(?i)\bJOIN\s+epg_sources\b"));
    for path in [
        "src/epg/query.rs",
        "src/epg/resolve.rs",
        "src/epg/search.rs",
    ] {
        assert!(
            reads.iter().any(|(p, _)| p == path),
            "the scan no longer sees the feed joins in {path}"
        );
    }
}

// ---------------------------------------------------------------------------
// Importers and run_import
// ---------------------------------------------------------------------------

const IMPORTERS: [&str; 3] = [
    "src/m3u/importer.rs",
    "src/xtream/sync.rs",
    "src/stalker/sync.rs",
];

/// Importers only build the catalog: `sources::run_import` records the
/// refresh (`last_refresh_at`, `last_error`) and sends the connecting, done
/// and error progress and `sources.changed`. Any literal phase name counts,
/// whether it goes to `progress(..)`, the `emit` closure or a `json!` payload.
fn importer_overreach(files: &[Source]) -> Vec<String> {
    let calls = re(
        r"\b(?:emit_changed|record_import|record_import_error|progress_error|progress_connecting)\b",
    );
    let phase = re(r"^(?:connecting|done|error)$");
    let event = re(r"\bsources\.changed\b");
    let sources = writes("sources");
    let refresh = re(r"\blast_(?:refresh_at|error)\b");
    let mut out = Vec::new();
    for f in files
        .iter()
        .filter(|f| IMPORTERS.contains(&f.path.as_str()))
    {
        for m in calls.find_iter(&f.code) {
            out.push(format!("{}: {}", f.at(m.start()), m.as_str()));
        }
        for l in &f.literals {
            let sql = squash(&l.body);
            let records = sources.is_match(&sql) && refresh.is_match(&sql);
            if phase.is_match(&sql) || event.is_match(&sql) || records {
                out.push(format!("{}: \"{sql}\"", f.at(l.start)));
            }
        }
    }
    out
}

#[test]
fn importers_leave_run_bookkeeping_to_run_import_check_bites() {
    let files = one(
        "src/xtream/sync.rs",
        "fn a() { sources::emit_changed(&state, Some(id), ChangeReason::Catalog); }\n\
         fn b() { record_import(c, id, None)?; record_import_version(c, id)?; }\n\
         fn c() { progress(&state, id, \"done\", n, None, None); }\n\
         fn d() { progress(&state, id, \"saving\", done, None, None); }\n\
         fn e() { state.emit(\"sources.changed\", json); }\n\
         fn f() { c.execute(\"UPDATE sources SET last_error = ?2 WHERE id = ?1\", p); }\n\
         fn g() { c.query_row(\"SELECT replace(url, 'a', 'b') FROM sources WHERE last_refresh_at IS NULL\", p, f); }\n\
         async fn k(emit: &Emit<'_>, total: u64) { emit(\"done\", total, Some(total), None); emit(\"error\", 0, None, Some(\"boom\")); }\n\
         fn h(emit: &Emit<'_>) { emit(\"connecting\", 0, None, None); }\n\
         fn i() { state.emit(\"import.progress\", json!({\"phase\": \"done\", \"sourceId\": id})); }\n\
         fn j(emit: &Emit<'_>) { emit(\"fetching\", 0, None, Some(\"Connecting to the portal\")); }\n\
         #[cfg(test)] mod tests { fn t() { assert!(ev.payload[\"done\"].as_u64().is_some()); } }",
    );
    let found = importer_overreach(&files);
    let lines: Vec<&str> = found
        .iter()
        .map(|s| s.split(": ").next().unwrap_or(""))
        .collect();
    assert_eq!(
        lines,
        [
            "src/xtream/sync.rs:1",
            "src/xtream/sync.rs:2",
            "src/xtream/sync.rs:3",
            "src/xtream/sync.rs:5",
            "src/xtream/sync.rs:6",
            "src/xtream/sync.rs:8",
            "src/xtream/sync.rs:8",
            "src/xtream/sync.rs:9",
            "src/xtream/sync.rs:10",
        ],
        "{found:?}"
    );
    let elsewhere = one(
        "src/sources/mod.rs",
        "fn a() { emit_changed(&s, None, r); }",
    );
    assert!(importer_overreach(&elsewhere).is_empty());
}

#[test]
fn importers_leave_run_bookkeeping_to_run_import() {
    for path in IMPORTERS {
        file(repo(), path);
    }
    let found = importer_overreach(repo());
    assert!(
        found.is_empty(),
        "importers only build the catalog; sources::run_import records the refresh and \
         sends connecting/done/error progress and sources.changed:\n{}",
        found.join("\n")
    );
}

// ---------------------------------------------------------------------------
// The remote control
// ---------------------------------------------------------------------------

/// The remote control never drives playback: its commands only become
/// `remote.command` app events that the UI applies, so the same server works
/// in server mode with no player. Flags the player module, mpv, the app RPC
/// router (which reaches `player.*` and `mpv.*` by name) and those method names.
fn remote_reaches_player(files: &[Source]) -> Vec<String> {
    let player = re(r"(?i)\bplayer\b|mpv|\b(?:build_router|dispatch|dispatch_json)\b");
    let method = re(r"(?i)^\s*(?:player|mpv)\.");
    let mut out = Vec::new();
    for f in files.iter().filter(|f| f.path.starts_with("src/remote/")) {
        for m in player.find_iter(&f.code) {
            out.push(format!("{}: {}", f.at(m.start()), m.as_str()));
        }
        for l in f.literals.iter().filter(|l| method.is_match(&l.body)) {
            out.push(format!("{}: \"{}\"", f.at(l.start), l.body));
        }
    }
    out
}

#[test]
fn the_remote_control_never_drives_the_player_check_bites() {
    let files = one(
        "src/remote/server.rs",
        "use crate::player::embedded;\n\
         use crate::{events, player};\n\
         fn a(m: &MpvHandle) { m.pause(); }\n\
         fn b() { let note = \"the player reports volume\"; } // drives the player\n\
         fn c() { super::player_status(); }\n\
         async fn d(state: &AppState) { crate::rpc::build_router().dispatch(state, \"mpv.command\", serde_json::json!([\"cycle\", \"pause\"])).await; }\n\
         async fn e(r: &RpcRouter) { let _ = r.dispatch_json(state, \"player.openExternal\", body).await; }\n\
         fn f(r: &mut RpcRouter) { r.register(\"remote.status\", h); let _ = \"playing\"; }",
    );
    let found = remote_reaches_player(&files);
    let lines: Vec<&str> = found
        .iter()
        .map(|s| s.split(": ").next().unwrap_or(""))
        .collect();
    assert_eq!(
        lines,
        [
            "src/remote/server.rs:1",
            "src/remote/server.rs:2",
            "src/remote/server.rs:3",
            "src/remote/server.rs:6",
            "src/remote/server.rs:6",
            "src/remote/server.rs:7",
            "src/remote/server.rs:6",
            "src/remote/server.rs:7",
        ],
        "{found:?}"
    );
}

#[test]
fn the_remote_control_never_drives_the_player() {
    let remote = repo()
        .iter()
        .filter(|f| f.path.starts_with("src/remote/"))
        .count();
    assert!(remote >= 4, "only {remote} remote files found");
    let found = remote_reaches_player(repo());
    assert!(
        found.is_empty(),
        "the remote core only emits remote.command events; the UI drives playback:\n{}",
        found.join("\n")
    );
}

// ---------------------------------------------------------------------------
// The M3U catch-up override
// ---------------------------------------------------------------------------

/// Functions that return channels straight from catalog rows and leave the
/// override to their callers: `(file, fn, why)`. A use of one turns rows into
/// channels just as `Channel::from` does, so its callers are checked instead.
const RAW_CHANNEL_HELPERS: [(&str, &str, &str); 3] = [
    (
        "src/catalog/mod.rs",
        "into_channel",
        "NamedRow's conversion itself; each reader applies the override after it",
    ),
    (
        "src/catalog/rpc.rs",
        "to_any",
        "lookup applies the override to the AnyItem::Channel it returns",
    ),
    (
        "src/live/mod.rs",
        "alternates",
        "live/rpc.rs alternates applies it after the parental filter",
    ),
];

/// Readers whose output keeps none of the catch-up fields: `(file, fn, why)`.
const CATCHUP_FREE_CHANNEL_READERS: [(&str, &str, &str); 1] = [(
    "src/remote/mod.rs",
    "refresh_channels",
    "RemoteChannel carries no catch-up fields",
)];

/// A row-to-channel conversion: `Channel::from`, or a use of a
/// [`RAW_CHANNEL_HELPERS`] function, called, named as a path
/// (`NamedRow::into_channel`) or passed by name (`.map(to_any)`).
fn channel_conversion() -> Regex {
    let names: Vec<&str> = RAW_CHANNEL_HELPERS.iter().map(|(_, n, _)| *n).collect();
    let names = names.join("|");
    re(&format!(
        r"\bChannel\s*::\s*from\b|::\s*(?:{names})\b|\b(?:{names})\s*\(|\(\s*(?:{names})\s*\)"
    ))
}

/// A source's catch-up override is applied on read, so changing it needs no
/// re-import: every function that turns catalog rows into channels calls
/// `catchup::m3u::apply_overrides` at least once per conversion (a reader
/// with two lists, like `catalog.neighbors`, applies it to both). The UI reads
/// `catchup` and `archive` straight off the channel and never re-applies it.
fn channels_without_catchup_override(files: &[Source]) -> Vec<String> {
    let conversion = channel_conversion();
    let apply = re(r"\bapply_overrides\s*\(");
    let exempt = |path: &str, name: &str| {
        RAW_CHANNEL_HELPERS
            .iter()
            .chain(&CATCHUP_FREE_CHANNEL_READERS)
            .any(|(p, n, _)| *p == path && *n == name)
    };
    let mut out = Vec::new();
    for f in files {
        for (name, open, close) in f.fn_bodies() {
            let body = &f.code[open..close];
            let converts = conversion.find_iter(body).count();
            let applies = apply.find_iter(body).count();
            if converts > applies && !exempt(&f.path, &name) {
                out.push(format!(
                    "{}: fn {name} turns rows into channels in {converts} places but calls \
                     catchup::m3u::apply_overrides in {applies}",
                    f.at(open)
                ));
            }
        }
    }
    out
}

#[test]
fn the_m3u_catchup_override_is_applied_on_every_channel_read_check_bites() {
    let files = one(
        "src/catalog/rpc.rs",
        "fn to_any(n: NamedRow) -> AnyItem { AnyItem::Channel(n.into_channel()) }\n\
         fn good(c: &Connection) { let mut v = rows.map(NamedRow::into_channel); crate::catchup::m3u::apply_overrides(c, &mut v)?; }\n\
         fn names_only(c: &Connection) { let mut v: Vec<_> = rows.map(|n| n.into_channel()).collect(); crate::channeledit::apply_names(c, &mut v)?; }\n\
         fn caller(c: &Connection) { let item = to_any(named); }\n\
         fn by_name(c: &Connection) { let items: Vec<_> = rows.map(to_any).collect(); }\n\
         fn direct(c: &Connection) { let ch = Channel::from(named.row); }\n\
         fn half(c: &Connection) {\n\
             let mut prev = prev.map(NamedRow::into_channel);\n\
             let mut next = next.map(NamedRow::into_channel);\n\
             crate::catchup::m3u::apply_overrides(c, prev.as_mut_slice())?;\n\
         }\n\
         fn noted(c: &Connection) {\n\
             // guide: M3U catch-up overrides are applied on read.\n\
             let alt = super::alternates(c, r, q)?; let _ = \"apply_overrides(c, &mut v)\";\n\
         }\n\
         fn fields(alt: Alternates) -> usize { alt.alternates.len() + rows.map(NamedRow::into_vod).count() }\n\
         #[cfg(test)] mod tests { fn t() { let _ = rows.map(NamedRow::into_channel); } }",
    );
    let found = channels_without_catchup_override(&files);
    let names: Vec<&str> = found
        .iter()
        .map(|s| s.split_whitespace().nth(2).unwrap_or(""))
        .collect();
    assert_eq!(
        names,
        ["names_only", "caller", "by_name", "direct", "half", "noted"],
        "{found:?}"
    );
    assert!(
        found[4].starts_with("src/catalog/rpc.rs:7:") && found[4].contains("in 2 places"),
        "{found:?}"
    );
    // An exemption names one function in one file.
    let elsewhere = one(
        "src/lists/mod.rs",
        "fn to_any(n: NamedRow) -> Channel { n.into_channel() }",
    );
    assert_eq!(channels_without_catchup_override(&elsewhere).len(), 1);
}

#[test]
fn the_m3u_catchup_override_is_applied_on_every_channel_read() {
    let found = channels_without_catchup_override(repo());
    assert!(
        found.is_empty(),
        "channels made from catalog rows go through catchup::m3u::apply_overrides, or the \
         source's catch-up override is lost on that read:\n{}",
        found.join("\n")
    );
    let conversion = channel_conversion();
    let converts = |path: &str, name: &str| {
        let f = file(repo(), path);
        f.fn_bodies()
            .iter()
            .any(|(n, a, b)| n == name && conversion.is_match(&f.code[*a..*b]))
    };
    for (path, name, _) in RAW_CHANNEL_HELPERS
        .iter()
        .chain(&CATCHUP_FREE_CHANNEL_READERS)
    {
        assert!(
            converts(path, name),
            "{path}: fn {name} no longer turns rows into channels; drop its exemption"
        );
    }
    for (path, name) in [
        ("src/catalog/rpc.rs", "channels"),
        ("src/catalog/rpc.rs", "lookup"),
        ("src/lists/mod.rs", "catalog_channels"),
        ("src/live/rpc.rs", "alternates"),
    ] {
        assert!(
            converts(path, name),
            "the scan no longer sees fn {name} in {path} turn rows into channels"
        );
    }
    let defined: Vec<&str> = repo()
        .iter()
        .filter(|f| f.fn_bodies().iter().any(|(n, ..)| n == "apply_overrides"))
        .map(|f| f.path.as_str())
        .collect();
    assert_eq!(
        defined,
        ["src/catchup/m3u.rs"],
        "the scan counts apply_overrides calls by name, so only catchup::m3u may define one"
    );
}
