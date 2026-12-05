//! Log lines never carry secrets.
//!
//! Users attach the log file to bug reports, so a `tracing` call must never
//! log a URL (its query or path can hold a username, password or token), a
//! portal URL, MAC or token, a username or password, the TMDB key, the
//! settings document, or the raw args of an RPC call. A URL goes through
//! `logging::redact_url` (or `redact_text`) first: inline, or through a local
//! bound from one in the same function.
//!
//! This test reads the source of the core, server and desktop crates, finds
//! every `tracing` event and span macro outside tests and comments, and
//! checks the name and the value of each field and format argument. A local
//! is traced back through the `let` bindings it came from, so a harmless
//! name bound from a URL is caught too. It sees names, not values, so it
//! catches the plain slip (`url = %url`); the redacting log writer in
//! `logging.rs` stays the runtime backstop.

use std::collections::BTreeSet;
use std::path::{Path, PathBuf};

/// Source folders scanned, relative to `crates/`.
const SCANNED: [&str; 3] = ["iptv-core/src", "iptv-server/src", "iptv-tauri/src"];

/// Level macros of `tracing`; their `*_span!` forms are checked too.
const LEVELS: [&str; 5] = ["trace", "debug", "info", "warn", "error"];

/// Parts of a name that mark a secret, or a value holding one, in a field
/// name or in an identifier a logged value reads. Matched against the
/// lowercased `_`/`.`-separated parts of the name (`api_key` also matches).
const SECRET_WORDS: [&str; 19] = [
    "url",
    "uri",
    "endpoint",
    "portal",
    "mac",
    "token",
    "username",
    "password",
    "passwd",
    "secret",
    "headers",
    "header",
    "config",
    "connection",
    "credentials",
    "signature",
    "cookie",
    "authorization",
    "apikey",
];

/// Names that mark a secret only as the whole name (or its last `.` part):
/// `user` is an account name, but `by_user` and `user_agent` are not.
const SECRET_NAMES: [&str; 1] = ["user"];

/// Calls whose result is safe to log because they mask what they are given.
/// The wrappers among them are checked in `the_redacting_wrappers_still_redact`.
/// Xtream logs `masked_username()`, never the username itself.
const SANITIZERS: [&str; 4] = ["redact_url", "redact_text", "log_url", "masked_username"];

/// `secret().part()` chains that keep only a part that carries no secret:
/// the path of a request to one of the app's own servers, without the query
/// string (proxy queries carry stream URLs with credentials).
const SAFE_PARTS: [(&str, &str); 1] = [("uri", "path")];

/// How many `let` bindings deep a value is traced back to what it read.
const MAX_LET_DEPTH: u8 = 6;

/// Wrappers counted as sanitizers: (file, function, the call it must make).
const WRAPPERS: [(&str, &str, &str); 2] = [
    // Remote guide URLs go through redact_url; local guide files show as paths.
    ("iptv-core/src/epg/fetch.rs", "log_url", "redact_url("),
    // Xtream logs the server and a masked username, never the full name.
    (
        "iptv-core/src/xtream/client.rs",
        "masked_username",
        "mask_username(",
    ),
];

/// Method calls that only reformat a value, so `redact_url(u).as_str()` is
/// still a redacted value and `url.clone()` still a URL.
const REFORMATS: [&str; 14] = [
    "self",
    "as_str",
    "to_string",
    "to_owned",
    "as_ref",
    "as_deref",
    "clone",
    "into_owned",
    "into",
    "unwrap",
    "unwrap_or_default",
    "expect",
    "trim",
    "replace",
];

/// Calls whose result holds what they are given: `String::from(url)`,
/// `Url::parse(&url)`, `x.unwrap_or(url)`. Any other function or method a
/// value is passed to derives something else from it.
const PASS_ON: [&str; 3] = ["from", "parse", "unwrap_or"];

/// Keywords that can precede `(` and pass its value on: `if (a) ..`,
/// `match (a, b) ..`, `return (..)`.
const KEYWORDS: [&str; 5] = ["if", "match", "return", "break", "in"];

/// Names a module must not log at all, even redacted.
struct FileRule {
    /// File, or folder when it ends with `/`, relative to `crates/`.
    path: &'static str,
    words: &'static [&'static str],
    why: &'static str,
}

const SETTINGS_WORDS: [&str; 10] = [
    "settings", "patch", "json", "merged", "doc", "next", "previous", "current", "text", "raw",
];

const FILE_RULES: [FileRule; 6] = [
    FileRule {
        path: "iptv-core/src/tmdb/",
        words: &["url", "key", "apikey", "expose", "bearer"],
        why: "TMDB logs the API path only: the request URL carries a v3 key",
    },
    FileRule {
        path: "iptv-core/src/settings/",
        words: &SETTINGS_WORDS,
        why: "the settings document holds the TMDB key",
    },
    FileRule {
        path: "iptv-core/src/state.rs",
        words: &SETTINGS_WORDS,
        why: "the stored settings JSON holds the TMDB key",
    },
    FileRule {
        path: "iptv-server/src/api.rs",
        words: &["args", "body"],
        why: "RPC args (and the body they are read from) can hold passwords",
    },
    FileRule {
        path: "iptv-core/src/rpc/mod.rs",
        words: &["args"],
        why: "RPC args can hold passwords",
    },
    FileRule {
        path: "iptv-tauri/src/lib.rs",
        words: &["args"],
        why: "RPC args can hold passwords",
    },
];

/// Reviewed calls the scan flags that log nothing secret:
/// (file relative to `crates/`, text inside the call, reason).
const ALLOWED: &[(&str, &str, &str)] = &[];

// ---------------------------------------------------------------------------
// Lexing: blank comments and literals without moving any byte
// ---------------------------------------------------------------------------

fn is_ident(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn wipe(v: &mut [u8], from: usize, to: usize) {
    let to = to.min(v.len());
    for x in &mut v[from.min(to)..to] {
        if *x != b'\n' {
            *x = b' ';
        }
    }
}

/// Rust source with comments blanked (`code`), and the same with the
/// contents of string and char literals blanked too (`mask`). Both keep
/// every byte offset and newline of the source, so a position found in
/// `mask`, where no comment or literal can fool a search, indexes `code`.
struct Blanked {
    code: Vec<u8>,
    mask: Vec<u8>,
}

fn blank(src: &str) -> Blanked {
    let b = src.as_bytes();
    let n = b.len();
    let mut code = b.to_vec();
    let mut mask = b.to_vec();
    let mut i = 0;
    while i < n {
        let c = b[i];
        if c == b'/' && b.get(i + 1) == Some(&b'/') {
            let end = b[i..].iter().position(|&x| x == b'\n').map_or(n, |p| i + p);
            wipe(&mut code, i, end);
            wipe(&mut mask, i, end);
            i = end;
        } else if c == b'/' && b.get(i + 1) == Some(&b'*') {
            let start = i;
            let mut depth = 0usize;
            while i < n {
                if b[i] == b'/' && b.get(i + 1) == Some(&b'*') {
                    depth += 1;
                    i += 2;
                } else if b[i] == b'*' && b.get(i + 1) == Some(&b'/') {
                    depth -= 1;
                    i += 2;
                    if depth == 0 {
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            wipe(&mut code, start, i);
            wipe(&mut mask, start, i);
        } else if c == b'"' {
            let mut hashes = 0;
            while i > hashes && b[i - 1 - hashes] == b'#' {
                hashes += 1;
            }
            let raw = i.checked_sub(hashes + 1).is_some_and(|r| {
                b[r] == b'r'
                    && (r == 0
                        || !is_ident(b[r - 1])
                        || (b[r - 1] == b'b' && (r < 2 || !is_ident(b[r - 2]))))
            });
            let start = i + 1;
            i += 1;
            if raw {
                let mut close = vec![b'"'];
                close.extend(std::iter::repeat_n(b'#', hashes));
                while i < n && !b[i..].starts_with(&close) {
                    i += 1;
                }
                wipe(&mut mask, start, i);
                i += close.len();
            } else {
                while i < n && b[i] != b'"' {
                    i += if b[i] == b'\\' { 2 } else { 1 };
                }
                wipe(&mut mask, start, i);
                i += 1;
            }
        } else if c == b'\'' {
            if b.get(i + 1) == Some(&b'\\') {
                let mut j = i + 3;
                while j < n && b[j] != b'\'' {
                    j += 1;
                }
                wipe(&mut mask, i + 1, j);
                i = j + 1;
            } else {
                let len = match b.get(i + 1).copied().unwrap_or(0) {
                    0..=0x7f => 1,
                    0xc0..=0xdf => 2,
                    0xe0..=0xef => 3,
                    _ => 4,
                };
                if b.get(i + 1 + len) == Some(&b'\'') {
                    wipe(&mut mask, i + 1, i + 1 + len);
                    i += 2 + len;
                } else {
                    // A lifetime or a loop label.
                    i += 1;
                }
            }
        } else {
            i += 1;
        }
    }
    Blanked { code, mask }
}

/// Index of the bracket closing the one at `open`.
fn close_of(mask: &[u8], open: usize) -> Option<usize> {
    let mut depth = 0i32;
    for (i, &c) in mask.iter().enumerate().skip(open) {
        match c {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(i);
                }
            }
            _ => {}
        }
    }
    None
}

fn find(hay: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    hay.get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|p| p + from)
}

fn skip_ws(mask: &[u8], mut i: usize) -> usize {
    while i < mask.len() && mask[i].is_ascii_whitespace() {
        i += 1;
    }
    i
}

/// The identifier starting at `i`, if one starts there.
fn word_at(mask: &[u8], i: usize) -> Option<&str> {
    if i >= mask.len() || !is_ident(mask[i]) || (i > 0 && is_ident(mask[i - 1])) {
        return None;
    }
    let end = mask[i..]
        .iter()
        .position(|&c| !is_ident(c))
        .map_or(mask.len(), |p| i + p);
    std::str::from_utf8(&mask[i..end]).ok()
}

/// Offsets of `word` as a whole word in `mask[from..to]`.
fn words(mask: &[u8], from: usize, to: usize, word: &str) -> Vec<usize> {
    let mut out = Vec::new();
    let mut i = from;
    while let Some(p) = find(&mask[..to], word.as_bytes(), i) {
        if word_at(mask, p) == Some(word) {
            out.push(p);
        }
        i = p + 1;
    }
    out
}

fn is_test_cfg(attr: &str) -> bool {
    attr == "cfg(test)"
        || attr
            .strip_prefix("cfg(all(")
            .and_then(|a| a.strip_suffix("))"))
            .is_some_and(|a| a.split(',').any(|p| p == "test"))
}

/// Blanks every item under `#[cfg(test)]` (or `#[cfg(all(test, ..))]`) and
/// returns the names of out-of-line test modules (`#[cfg(test)] mod tests;`).
fn drop_test_items(b: &mut Blanked) -> Vec<String> {
    let mut out_of_line = Vec::new();
    let mut i = 0;
    while let Some(p) = find(&b.mask, b"#[", i) {
        let Some(end) = close_of(&b.mask, p + 1) else {
            break;
        };
        let attr: String = b.mask[p + 2..end]
            .iter()
            .filter(|c| !c.is_ascii_whitespace())
            .map(|&c| c as char)
            .collect();
        if !is_test_cfg(&attr) {
            i = end + 1;
            continue;
        }
        let (mut j, mut depth, mut item_end) = (end + 1, 0i32, b.mask.len());
        while j < b.mask.len() {
            match b.mask[j] {
                b'{' if depth == 0 => {
                    item_end = close_of(&b.mask, j).map_or(b.mask.len(), |e| e + 1);
                    break;
                }
                b';' if depth == 0 => {
                    item_end = j + 1;
                    let item = String::from_utf8_lossy(&b.mask[end + 1..j]).into_owned();
                    let tokens: Vec<&str> = item.split_whitespace().collect();
                    if let Some(k) = tokens.iter().position(|t| *t == "mod") {
                        if let Some(name) = tokens.get(k + 1) {
                            out_of_line.push((*name).to_string());
                        }
                    }
                    break;
                }
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                _ => {}
            }
            j += 1;
        }
        wipe(&mut b.code, p, item_end);
        wipe(&mut b.mask, p, item_end);
        i = item_end;
    }
    out_of_line
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

/// One `tracing` macro call: where its name starts and its parentheses.
struct Call {
    at: usize,
    open: usize,
    close: usize,
}

fn tracing_calls(mask: &[u8]) -> Vec<Call> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < mask.len() {
        let Some(word) = word_at(mask, i) else {
            i += 1;
            continue;
        };
        let start = i;
        i += word.len();
        let level = word.strip_suffix("_span").unwrap_or(word);
        if !LEVELS.contains(&level) {
            continue;
        }
        let qualified = start >= 2 && &mask[start - 2..start] == b"::";
        if qualified && !mask[..start].ends_with(b"tracing::") {
            continue;
        }
        let bang = skip_ws(mask, i);
        if mask.get(bang) != Some(&b'!') {
            continue;
        }
        let open = skip_ws(mask, bang + 1);
        if mask.get(open) != Some(&b'(') {
            continue;
        }
        if let Some(close) = close_of(mask, open) {
            out.push(Call {
                at: start,
                open,
                close,
            });
        }
    }
    out
}

/// Trimmed ranges of the comma-separated arguments in `mask[from..to]`.
fn split_args(mask: &[u8], from: usize, to: usize) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let (mut depth, mut start) = (0i32, from);
    let mut push = |s: usize, e: usize| {
        let mut s = s;
        let mut e = e;
        while s < e && mask[s].is_ascii_whitespace() {
            s += 1;
        }
        while e > s && mask[e - 1].is_ascii_whitespace() {
            e -= 1;
        }
        if s < e {
            out.push((s, e));
        }
    };
    for (i, &c) in mask.iter().enumerate().take(to).skip(from) {
        match c {
            b'(' | b'[' | b'{' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            b',' if depth == 0 => {
                push(start, i);
                start = i + 1;
            }
            _ => {}
        }
    }
    push(start, to);
    out
}

/// End (exclusive) of the string literal starting at `s` (`"`, `r"`, `r#"`).
fn literal_end(mask: &[u8], s: usize) -> Option<usize> {
    let mut i = s;
    if mask.get(i) == Some(&b'r') {
        i += 1;
    }
    let mut hashes = 0;
    while mask.get(i) == Some(&b'#') {
        hashes += 1;
        i += 1;
    }
    if mask.get(i) != Some(&b'"') {
        return None;
    }
    let close = find(mask, b"\"", i + 1)?;
    Some(close + 1 + hashes)
}

/// Identifiers named inside `{..}` of a format string (`{url}`, `{url:?}`).
fn inline_args(literal: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(literal);
    let mut out = Vec::new();
    let mut rest = text.as_ref();
    while let Some(p) = rest.find('{') {
        if rest[p + 1..].starts_with('{') {
            rest = &rest[p + 2..];
            continue;
        }
        let inner = &rest[p + 1..];
        let end = inner.find('}').unwrap_or(inner.len());
        let name = inner[..end].split(':').next().unwrap_or("").trim();
        let first = name.bytes().next();
        if first.is_some_and(|c| c.is_ascii_alphabetic() || c == b'_') && name.bytes().all(is_ident)
        {
            out.push(name.to_string());
        }
        rest = &inner[end.min(inner.len())..];
    }
    out
}

/// Identifiers named by string literals in `mask[s..e]` used as format strings.
fn inline_args_in(b: &Blanked, s: usize, e: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = s;
    while i < e {
        if b.mask[i] == b'"' {
            let close = find(&b.mask[..e], b"\"", i + 1).unwrap_or(e);
            out.extend(inline_args(&b.code[i + 1..close]));
            i = close + 1;
        } else {
            i += 1;
        }
    }
    out
}

fn is_secret_name(name: &str) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.split(['_', '.']).any(|p| SECRET_WORDS.contains(&p))
        || lower.replace('_', "").contains("apikey")
        || SECRET_NAMES.contains(&lower.rsplit('.').next().unwrap_or(""))
}

fn has_part(name: &str, words: &[&str]) -> bool {
    let lower = name.to_ascii_lowercase();
    lower.split(['_', '.']).any(|p| words.contains(&p))
        || (words.contains(&"apikey") && lower.replace('_', "").contains("apikey"))
}

/// What the last `let name = ..` before `before`, in the same function, was
/// given.
struct Binding {
    /// Its value calls a sanitizer.
    sanitized: bool,
    /// Its value can be a secret or hold one: a secret it reads outside a
    /// sanitizer call flows into it.
    tainted: bool,
}

/// The last `let name = ..` before `before` in the same function, traced
/// back through the bindings whose values flow into it. `None` when there
/// is no such `let` (a parameter, a pattern or loop binding).
fn binding(b: &Blanked, before: usize, name: &str, depth: u8) -> Option<Binding> {
    let mask = &b.mask;
    let fn_start = words(mask, 0, before, "fn").last().copied().unwrap_or(0);
    let mut last = None;
    for p in words(mask, fn_start, before, "let") {
        let mut j = skip_ws(mask, p + 3);
        if word_at(mask, j) == Some("mut") {
            j = skip_ws(mask, j + 3);
        }
        if word_at(mask, j) != Some(name) {
            continue;
        }
        let Some(eq) = find(&mask[..before], b"=", j) else {
            continue;
        };
        let mut depth = 0i32;
        let mut end = before;
        for (k, &c) in mask.iter().enumerate().take(before).skip(eq + 1) {
            match c {
                b'(' | b'[' | b'{' => depth += 1,
                b')' | b']' | b'}' => depth -= 1,
                b';' if depth == 0 => {
                    end = k;
                    break;
                }
                _ => {}
            }
        }
        last = Some((p, eq + 1, end));
    }
    let (at, s, e) = last?;
    let (read, sanitized) = reads(b, s, e);
    let tainted = read
        .iter()
        .any(|r| r.flows && is_secret_read(b, at, r, depth + 1));
    Some(Binding { sanitized, tainted })
}

/// True when reading `r` before `at` can expose a secret: a secret-named
/// field or method, a secret-named local not bound from a sanitizer alone,
/// or any local a secret flows into.
fn is_secret_read(b: &Blanked, at: usize, r: &Read, depth: u8) -> bool {
    if REFORMATS.contains(&r.name.as_str()) {
        return false;
    }
    if r.member || depth > MAX_LET_DEPTH {
        return is_secret_name(&r.name);
    }
    match binding(b, at, &r.name, depth) {
        Some(bound) => bound.tainted || (is_secret_name(&r.name) && !bound.sanitized),
        None => is_secret_name(&r.name),
    }
}

/// True when `r` is a local bound, before `at`, from a sanitizer call and
/// nothing secret outside it.
fn is_redacted_local(b: &Blanked, at: usize, r: &Read) -> bool {
    !r.member && binding(b, at, &r.name, 0).is_some_and(|x| x.sanitized && !x.tainted)
}

/// An identifier a value expression reads.
struct Read {
    name: String,
    /// A field or method (`x.url`), not a local.
    member: bool,
    /// What it holds can be the expression's value, or a part of it.
    flows: bool,
}

/// End of the `uri().path()` chain (a [`SAFE_PARTS`] entry) that starts
/// with the word `w` at `i`, if one does.
fn safe_part_end(m: &[u8], i: usize, w: &str) -> Option<usize> {
    let (_, part) = SAFE_PARTS.iter().find(|(secret, _)| *secret == w)?;
    let mut j = skip_ws(m, i + w.len());
    if m.get(j) == Some(&b'(') && m.get(skip_ws(m, j + 1)) == Some(&b')') {
        j = skip_ws(m, skip_ws(m, j + 1) + 1);
    }
    if m.get(j) != Some(&b'.') {
        return None;
    }
    j = skip_ws(m, j + 1);
    if word_at(m, j) != Some(part) {
        return None;
    }
    let open = skip_ws(m, j + part.len());
    let close = skip_ws(m, open + 1);
    (m.get(open) == Some(&b'(') && m.get(close) == Some(&b')')).then_some(close + 1)
}

/// Past the `(..)` at `j` and the blanks after it, or `j` when no call is
/// there.
fn past_call(m: &[u8], j: usize) -> usize {
    if m.get(j) == Some(&b'(') {
        close_of(m, j).map_or(m.len(), |c| skip_ws(m, c + 1))
    } else {
        j
    }
}

/// True when what the identifier `m[i..i + len]` holds can be the value of
/// the expression `m`, or a part of it. Only [`REFORMATS`] may follow it (a
/// call of the identifier itself, as in `req.uri()`, returns what it names;
/// `url.len()` or `c.server` derive something else, judged by its own name),
/// and no enclosing call of a function or method may take it as an argument,
/// except [`PASS_ON`] calls. Macros (`format!`), constructors (`Some`),
/// struct literals and [`KEYWORDS`] pass it on.
fn flows(m: &[u8], i: usize, len: usize) -> bool {
    let mut j = past_call(m, skip_ws(m, i + len));
    loop {
        match m.get(j) {
            Some(b'?') => j = skip_ws(m, j + 1),
            Some(b'.') if m.get(j + 1) != Some(&b'.') => {
                let k = skip_ws(m, j + 1);
                match word_at(m, k) {
                    Some(w) if REFORMATS.contains(&w) => {
                        j = past_call(m, skip_ws(m, k + w.len()));
                    }
                    _ => return false,
                }
            }
            _ => break,
        }
    }
    let mut depth = 0i32;
    for k in (0..i).rev() {
        match m[k] {
            b')' | b']' | b'}' => depth += 1,
            b'(' | b'[' | b'{' if depth > 0 => depth -= 1,
            b'(' => {
                let Some(p) = (0..k).rev().find(|&p| !m[p].is_ascii_whitespace()) else {
                    continue;
                };
                if m[p] == b'>' {
                    // `f::<T>(..)`
                    return false;
                }
                if !is_ident(m[p]) {
                    // Grouping, a tuple, or a macro (`name!(..)`).
                    continue;
                }
                let start = (0..=p)
                    .rev()
                    .find(|&q| !is_ident(m[q]))
                    .map_or(0, |q| q + 1);
                let callee = std::str::from_utf8(&m[start..=p]).unwrap_or("");
                let passes = callee.starts_with(|c: char| c.is_ascii_uppercase())
                    || PASS_ON.contains(&callee)
                    || KEYWORDS.contains(&callee);
                if !passes {
                    return false;
                }
            }
            _ => {}
        }
    }
    true
}

/// What a value expression `mask[s..e]` reads outside sanitizer calls, and
/// whether it called one. Path segments (`crate::logging::`), struct field
/// labels (`url: ..`) and nested `tracing` calls (their value is `()`) are
/// skipped.
fn reads(b: &Blanked, s: usize, e: usize) -> (Vec<Read>, bool) {
    let mut m = b.mask[s..e].to_vec();
    let mut c = b.code[s..e].to_vec();
    for call in tracing_calls(&b.mask[s..e]) {
        wipe(&mut m, call.at, call.close + 1);
        wipe(&mut c, call.at, call.close + 1);
    }
    let mut sanitized = false;
    let mut i = 0;
    while i < m.len() {
        let Some(w) = word_at(&m, i).map(str::to_owned) else {
            i += 1;
            continue;
        };
        let paren = skip_ws(&m, i + w.len());
        if SANITIZERS.contains(&w.as_str()) && m.get(paren) == Some(&b'(') {
            let close = close_of(&m, paren).unwrap_or(m.len() - 1);
            wipe(&mut m, i, close + 1);
            wipe(&mut c, i, close + 1);
            sanitized = true;
            i = close + 1;
        } else if let Some(end) = safe_part_end(&m, i, &w) {
            wipe(&mut m, i, end);
            wipe(&mut c, i, end);
            sanitized = true;
            i = end;
        } else {
            i += w.len();
        }
    }
    let blanked = Blanked { code: c, mask: m };
    let m = &blanked.mask;
    let mut out = Vec::new();
    let mut i = 0;
    while i < m.len() {
        let Some(w) = word_at(m, i) else {
            i += 1;
            continue;
        };
        let after = skip_ws(m, i + w.len());
        let path_segment = m[after..].starts_with(b"::");
        let label = m.get(after) == Some(&b':') && !path_segment;
        let number = w.as_bytes()[0].is_ascii_digit();
        if !path_segment && !label && !number {
            out.push(Read {
                name: w.to_string(),
                member: i > 0 && m[i - 1] == b'.',
                flows: flows(m, i, w.len()),
            });
        }
        i += w.len();
    }
    for name in inline_args_in(&blanked, 0, m.len()) {
        out.push(Read {
            name,
            member: false,
            flows: true,
        });
    }
    (out, sanitized)
}

/// A logged field name and the range of its value; a format-string argument
/// `{x}` is the name and the value at once, so it has no range.
type Pair = (Option<String>, Option<(usize, usize)>);

/// Problems in one `tracing` call of `file` (relative to `crates/`).
fn check_call(file: &str, b: &Blanked, call: &Call) -> BTreeSet<String> {
    let mut problems = BTreeSet::new();
    let local_ok = |r: &Read| is_redacted_local(b, call.at, r);
    // A secret-named read is a problem wherever it is; another local only
    // when a secret flowed into it and its value flows into the logged one.
    let leaks = |r: &Read| (r.flows || is_secret_name(&r.name)) && is_secret_read(b, call.at, r, 0);
    let mut pairs: Vec<Pair> = Vec::new();
    for (s, e) in split_args(&b.mask, call.open + 1, call.close) {
        let m = &b.mask[s..e];
        let lead = word_at(m, 0).unwrap_or("");
        let after_lead = skip_ws(m, lead.len());
        if ["target", "parent", "name"].contains(&lead)
            && m.get(after_lead) == Some(&b':')
            && m.get(after_lead + 1) != Some(&b':')
        {
            continue;
        }
        if let Some(end) = literal_end(m, 0) {
            let rest = skip_ws(m, end);
            if m.get(rest) == Some(&b'=') && m.get(rest + 1) != Some(&b'=') {
                let name = String::from_utf8_lossy(&b.code[s + 1..s + end - 1]).into_owned();
                pairs.push((Some(name), Some((s + rest + 1, e))));
            } else {
                for name in inline_args(&b.code[s..s + end]) {
                    pairs.push((Some(name), None));
                }
            }
            continue;
        }
        let sig = usize::from(matches!(m.first(), Some(b'%' | b'?')));
        let mut k = sig;
        while k < m.len() && (is_ident(m[k]) || m[k] == b'.') {
            k += 1;
        }
        let path = String::from_utf8_lossy(&m[sig..k]).into_owned();
        let eq = skip_ws(m, k);
        let is_field =
            k > sig && m.get(eq) == Some(&b'=') && !matches!(m.get(eq + 1), Some(b'=' | b'>'));
        if is_field {
            pairs.push((Some(path), Some((s + eq + 1, e))));
        } else {
            let whole = k == m.len() && k > sig;
            pairs.push((whole.then_some(path), Some((s + sig, e))));
        }
    }

    for (name, value) in &pairs {
        let (read, sanitizer) = match value {
            Some((s, e)) => reads(b, *s, *e),
            None => (
                vec![Read {
                    name: name.clone().unwrap_or_default(),
                    member: false,
                    flows: true,
                }],
                false,
            ),
        };
        let plain: Vec<&Read> = read
            .iter()
            .filter(|r| !REFORMATS.contains(&r.name.as_str()))
            .collect();
        let redacted = (sanitizer && plain.iter().all(|r| !leaks(r)))
            || (plain.len() == 1 && local_ok(plain[0]));
        if let Some(n) = name {
            if is_secret_name(n) && !redacted {
                problems.insert(format!(
                    "`{n}` is logged without logging::redact_url / redact_text"
                ));
            }
        }
        for r in plain {
            if !leaks(r) {
                continue;
            }
            problems.insert(if is_secret_name(&r.name) {
                format!(
                    "the logged value reads `{}` without logging::redact_url / redact_text",
                    r.name
                )
            } else {
                format!(
                    "the logged value reads `{}`, bound from a URL or secret that \
                     did not go through logging::redact_url / redact_text",
                    r.name
                )
            });
        }
    }

    for rule in FILE_RULES
        .iter()
        .filter(|r| file == r.path || (r.path.ends_with('/') && file.starts_with(r.path)))
    {
        let mut names: Vec<String> = Vec::new();
        let mut i = call.open;
        while i < call.close {
            match word_at(&b.mask, i) {
                Some(w) => {
                    let after = skip_ws(&b.mask, i + w.len());
                    if !b.mask[after..].starts_with(b"::") {
                        names.push(w.to_string());
                    }
                    i += w.len();
                }
                None => i += 1,
            }
        }
        names.extend(inline_args_in(b, call.open, call.close));
        for n in names.iter().filter(|n| has_part(n, rule.words)) {
            problems.insert(format!("`{n}` must not be logged here: {}", rule.why));
        }
    }
    problems
}

fn line_of(mask: &[u8], at: usize) -> usize {
    mask[..at].iter().filter(|&&c| c == b'\n').count() + 1
}

fn snippet(b: &Blanked, call: &Call) -> String {
    let prefix = b"tracing::";
    let start = if b.mask[..call.at].ends_with(prefix) {
        call.at - prefix.len()
    } else {
        call.at
    };
    let text = String::from_utf8_lossy(&b.code[start..=call.close]);
    let flat = text.split_whitespace().collect::<Vec<_>>().join(" ");
    flat.chars().take(160).collect()
}

/// A flagged call: where it is, what it logs, and why it was flagged.
struct Finding {
    file: String,
    line: usize,
    snippet: String,
    reason: String,
}

impl std::fmt::Display for Finding {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "{}:{}: {}\n    {}",
            self.file, self.line, self.reason, self.snippet
        )
    }
}

/// Checks the non-test `tracing` calls of already blanked source.
fn scan_blanked(file: &str, b: &Blanked) -> (usize, Vec<Finding>) {
    let calls = tracing_calls(&b.mask);
    let mut found = Vec::new();
    for call in &calls {
        for reason in check_call(file, b, call) {
            found.push(Finding {
                file: file.to_string(),
                line: line_of(&b.mask, call.at),
                snippet: snippet(b, call),
                reason,
            });
        }
    }
    (calls.len(), found)
}

/// Scans one source file (`file` is its path relative to `crates/`).
/// Returns the number of `tracing` calls seen and the flagged ones.
fn scan_source(file: &str, src: &str) -> (usize, Vec<Finding>) {
    let mut b = blank(&src.replace("\r\n", "\n"));
    drop_test_items(&mut b);
    scan_blanked(file, &b)
}

fn crates_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .to_path_buf()
}

fn rust_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("read {}: {e}", dir.display()))
        .map(|e| e.expect("dir entry").path())
        .collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            rust_files(&p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            out.push(p);
        }
    }
}

fn rel(p: &Path) -> String {
    p.strip_prefix(crates_dir())
        .expect("under crates/")
        .to_string_lossy()
        .replace('\\', "/")
}

/// Scans every source file of [`SCANNED`], skipping out-of-line test modules.
fn scan_repo() -> (usize, Vec<Finding>) {
    let mut files = Vec::new();
    for root in SCANNED {
        rust_files(&crates_dir().join(root), &mut files);
    }
    let mut parsed = Vec::new();
    let mut test_files: BTreeSet<String> = BTreeSet::new();
    for path in files {
        let src = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
        let mut b = blank(&src.replace("\r\n", "\n"));
        let file = rel(&path);
        let stem_dir = match path.file_name().and_then(|n| n.to_str()) {
            Some("mod.rs" | "lib.rs" | "main.rs") => file.rsplit_once('/').map_or("", |x| x.0),
            _ => file.strip_suffix(".rs").unwrap_or(&file),
        }
        .to_string();
        for module in drop_test_items(&mut b) {
            test_files.insert(format!("{stem_dir}/{module}.rs"));
            test_files.insert(format!("{stem_dir}/{module}/"));
        }
        parsed.push((file, b));
    }
    let mut calls = 0;
    let mut found = Vec::new();
    for (file, b) in &parsed {
        let in_tests = test_files
            .iter()
            .any(|t| file == t || (t.ends_with('/') && file.starts_with(t.as_str())));
        if in_tests {
            continue;
        }
        let (n, f) = scan_blanked(file, b);
        calls += n;
        found.extend(f);
    }
    (calls, found)
}

fn allowed(f: &Finding) -> bool {
    ALLOWED
        .iter()
        .any(|(file, text, _)| f.file == *file && f.snippet.contains(text))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[test]
fn log_calls_never_carry_urls_credentials_settings_or_rpc_args() {
    let (calls, found) = scan_repo();
    // A broken extractor would find nothing and pass; the crates log far more.
    assert!(
        calls > 250,
        "only {calls} tracing calls found; the scan is broken"
    );
    let unexplained: Vec<String> = found
        .iter()
        .filter(|f| !allowed(f))
        .map(ToString::to_string)
        .collect();
    assert!(
        unexplained.is_empty(),
        "these log calls can write a secret to the log file. Pass URLs through \
         iptv_core::logging::redact_url (or redact_text), or a local bound from one, \
         and never log credentials, the settings document or RPC args:\n{}",
        unexplained.join("\n")
    );
    let stale: Vec<&str> = ALLOWED
        .iter()
        .filter(|(file, text, _)| {
            !found
                .iter()
                .any(|f| f.file == *file && f.snippet.contains(text))
        })
        .map(|(_, text, _)| *text)
        .collect();
    assert!(
        stale.is_empty(),
        "allowlist entries match nothing: {stale:?}"
    );
}

#[test]
fn the_scan_flags_secrets_in_synthetic_log_calls() {
    let bad: [(&str, &str); 26] = [
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { tracing::info!(url = %url, "fetch"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(cfg: &Cfg) { tracing::warn!(user = %cfg.username, pass = %cfg.password, "login"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(src: &Src) { tracing::debug!("loading {}", src.url); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { tracing::debug!("loading {url:?}"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(t: &str) { let token = t; tracing::info!(?token); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(r: &R) { tracing::info!(headers = ?r.headers(), "request"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(u: &str) { let shown = u.to_string(); tracing::info!(url = %shown, "x"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            "fn f(s: &Session) {\n    tracing::trace!(\n        portal = %s.endpoint,\n        mac = %s.mac,\n        \"handshake\",\n    );\n}",
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(u: &str) { tracing::warn!(message = %format!("GET {u} failed", u = src.url), "x"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(e: &E) { tracing::info_span!("http", endpoint = %e.full_url()); }"#,
        ),
        (
            "iptv-core/src/tmdb/client.rs",
            r#"fn f(url: &str) { tracing::debug!(url = %crate::logging::redact_url(url), "tmdb"); }"#,
        ),
        (
            "iptv-core/src/tmdb/client.rs",
            r#"fn f(k: &Key) { tracing::debug!(k = %k.expose(), "tmdb"); }"#,
        ),
        (
            "iptv-core/src/settings/mod.rs",
            r#"fn f(next: &Settings) { tracing::info!(?next, "settings updated"); }"#,
        ),
        (
            "iptv-core/src/state.rs",
            r#"fn f(json: &str) { tracing::warn!("bad settings: {json}"); }"#,
        ),
        (
            "iptv-server/src/api.rs",
            r#"fn f(cmd: &str, args: Value) { tracing::info!(%cmd, ?args, "rpc"); }"#,
        ),
        (
            "iptv-core/src/rpc/mod.rs",
            r#"fn f(cmd: &str, args: Value) { tracing::warn!(cmd, detail = %args.to_string(), "rpc error"); }"#,
        ),
        // The username itself instead of masked_username().
        (
            "iptv-core/src/xtream/client.rs",
            r#"fn f(&self, err: E) { tracing::warn!(server = %self.server, user = %self.username, error = %err, "xtream request failed"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(name: &str) { tracing::info!(user = %name, "login"); }"#,
        ),
        // A portal URL, through a local.
        (
            "iptv-core/src/stalker/session.rs",
            r#"fn f(&self) { let portal = &self.config.portal_url; tracing::trace!(%portal, "stalker portal"); }"#,
        ),
        // A local bound from a raw URL in one branch and a redacted one in the other.
        (
            "iptv-core/src/epg/ingest.rs",
            r#"fn f(url: String) { let shown = if url.len() > 3 { url.clone() } else { fetch::log_url(&url) }; tracing::info!(url = %shown, "EPG refresh started"); }"#,
        ),
        // Locals with harmless names, bound (two lets deep) from a secret.
        (
            "iptv-core/src/x.rs",
            r#"fn f(c: &Cfg) { let p = c.portal_url.clone(); let host = p.as_str(); tracing::info!(target_host = %host, "x"); }"#,
        ),
        // A whole request URI, query string included.
        (
            "iptv-core/src/remote/server.rs",
            r#"fn f(req: &Request) { tracing::warn!(uri = %req.uri(), "remote control: request rejected"); }"#,
        ),
        (
            "iptv-server/src/lib.rs",
            r#"fn f(req: &Request) { tracing::info_span!("http", method = %req.method(), path = %req.uri()); }"#,
        ),
        // A secret passed on by a constructor, a macro or a conversion.
        (
            "iptv-core/src/x.rs",
            r#"fn f(c: &Cfg) { let target = Some(format!("{}/c/", c.portal_url)); tracing::info!(?target, "x"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { let addr = String::from(url).replace("http:", "https:"); tracing::info!("GET {addr}"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { let addr = match url.len() { 0 => "none".to_string(), _ => url.to_owned() }; tracing::info!(%addr, "x"); }"#,
        ),
    ];
    for (file, src) in bad {
        let (calls, found) = scan_source(file, src);
        assert_eq!(calls, 1, "the call in this snippet was not found: {src}");
        assert!(!found.is_empty(), "not flagged: {src}");
    }

    let good: [(&str, &str); 17] = [
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { tracing::info!(url = %crate::logging::redact_url(url), "fetch"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { let shown = crate::logging::redact_url(url); tracing::info!(url = %shown, "fetch"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(u: &str) { let safe_url = redact_url(u); tracing::info!("fetch {safe_url} failed"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(c: &C, err: E) { tracing::warn!(server = %c.server, user = %c.masked_username(), error = %err, "request URL refused"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(e: E) { tracing::warn!(error = %crate::logging::redact_text(&error_text(&e)), "refresh failed"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            "fn f(url: &str) {\n    // tracing::info!(url = %url);\n    /* tracing::info!(url = %url); */\n    let _ = \"tracing::info!(url = %url)\";\n}",
        ),
        (
            "iptv-core/src/x.rs",
            "fn f() {}\n#[cfg(test)]\nmod tests {\n    fn t(url: &str) { tracing::info!(url = %url); }\n}",
        ),
        (
            "iptv-server/src/api.rs",
            r#"fn f(cmd: &str, args: Value) { tracing::info!(%cmd, ms, message = %e.message, "rpc error"); }"#,
        ),
        (
            "iptv-core/src/tmdb/client.rs",
            r#"fn f(path: &str) { tracing::debug!(path, status = 200, "tmdb request"); }"#,
        ),
        // The path of a request URI, without its query string.
        (
            "iptv-core/src/remote/server.rs",
            r#"fn f(req: &Request, d: D) { tracing::warn!(method = %req.method(), path = req.uri().path(), reason = ?d, "remote control: request rejected"); }"#,
        ),
        // `user` is a secret only as a whole name.
        (
            "iptv-core/src/sources/mod.rs",
            r#"fn f(run: &Run) { tracing::info!(by_user = run.user_cancelled(), "import stopped"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(c: &C) { let user = c.masked_username(); tracing::info!(%user, "login"); }"#,
        ),
        // Every branch redacts or reads nothing secret.
        (
            "iptv-core/src/x.rs",
            r#"fn f(u: &str, path: &Path, remote: bool) { let shown = if remote { redact_url(u) } else { path.display().to_string() }; tracing::info!(url = %shown, "guide"); }"#,
        ),
        // Values derived from a secret, not holding it: a length, a reply
        // fetched from a URL, a field of a client built from a config.
        (
            "iptv-core/src/x.rs",
            r#"fn f(url: &str) { let n = url.len(); tracing::info!(n, "x"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"async fn f(http: &Client, url: &str) { let resp = http.get(url).send().await?; let status = resp.status(); tracing::debug!(%status, "x"); }"#,
        ),
        (
            "iptv-core/src/x.rs",
            r#"fn f(cfg: Cfg) { let client = XtreamClient::new(cfg.clone())?; tracing::info!(server = %client.server, user = %client.masked_username(), "x"); }"#,
        ),
        // A log call nested in a `let` value is not part of the value.
        (
            "iptv-core/src/x.rs",
            r#"fn f(&self) { let bytes = loop { tracing::warn!(user = %self.masked_username(), "retry"); break 1; }; tracing::debug!(bytes, "x"); }"#,
        ),
    ];
    for (file, src) in good {
        let (_, found) = scan_source(file, src);
        let found: Vec<String> = found.iter().map(ToString::to_string).collect();
        assert!(found.is_empty(), "flagged a safe call: {src}\n{found:?}");
    }
}

#[test]
fn the_redacting_wrappers_still_redact() {
    for (file, func, inner) in WRAPPERS {
        let path = crates_dir().join(file);
        let src = std::fs::read_to_string(&path)
            .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
        let b = blank(&src.replace("\r\n", "\n"));
        let at = words(&b.mask, 0, b.mask.len(), "fn")
            .into_iter()
            .find(|&p| word_at(&b.mask, skip_ws(&b.mask, p + 2)) == Some(func))
            .unwrap_or_else(|| panic!("{file}: fn {func} not found"));
        let open = find(&b.mask, b"{", at).expect("fn body");
        let close = close_of(&b.mask, open).expect("fn body end");
        let body = String::from_utf8_lossy(&b.mask[open..close]);
        assert!(
            body.contains(inner),
            "{file}: {func} no longer calls {inner}, so the log scan must stop \
             treating it as redacting"
        );
    }
}
