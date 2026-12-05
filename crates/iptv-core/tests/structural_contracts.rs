//! Rules about the shape of the core that the compiler does not check.
//!
//! - Every field of the Xtream wire structs in `xtream/raw.rs` decodes through
//!   a lenient helper and has a default. Panels send numbers as strings,
//!   `"N/A"`, arrays where strings belong and `null` for lists, and one strict
//!   field would fail a whole list.
//! - `rpc::init_all` starts the M3U, Xtream and Stalker modules, which register
//!   the importers, before `sources` (its startup refresh looks the importers
//!   up) and before `backup` (applying a parked restore runs an import).
//! - Serde structs anywhere in `iptv-core` name their fields in camelCase,
//!   the names the TypeScript UI reads; only the files that mirror a
//!   provider's format (Xtream, TMDB) are exempt.
//! - Every table that stores an item id per source is listed in `REF_TABLES`
//!   of `m3u/remap.rs`, so a re-import that changes M3U item ids keeps the
//!   favorites, positions and other user state stored in it.
//! - The long-read HTTP timeout outlasts the M3U playlist response-head
//!   deadline, so a slow playlist server meets the deadline and its message,
//!   not a client read timeout.
//!
//! The source rules read the Rust source of `iptv-core` with comments,
//! string contents and `#[cfg(test)]` items blanked out.

use std::path::{Path, PathBuf};
use std::time::Duration;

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

/// Index of the bracket opening the one at `close`.
fn open_of(mask: &[u8], close: usize) -> Option<usize> {
    let mut depth = 0i32;
    for i in (0..=close).rev() {
        match mask[i] {
            b')' | b']' | b'}' => depth += 1,
            b'(' | b'[' | b'{' => {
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

/// The identifier ending right before `end` (spaces skipped), and its start.
fn word_before(mask: &[u8], end: usize) -> Option<(usize, &str)> {
    let last = (0..end).rev().find(|&i| !mask[i].is_ascii_whitespace())?;
    if !is_ident(mask[last]) {
        return None;
    }
    let start = (0..=last)
        .rev()
        .find(|&i| !is_ident(mask[i]))
        .map_or(0, |i| i + 1);
    Some((start, std::str::from_utf8(&mask[start..=last]).ok()?))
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

/// Blanks every item under `#[cfg(test)]` (or `#[cfg(all(test, ..))]`).
fn drop_test_items(b: &mut Blanked) {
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
}

/// Source with CRLF normalised, comments and test items blanked.
fn parse(src: &str) -> Blanked {
    let mut b = blank(&src.replace("\r\n", "\n"));
    drop_test_items(&mut b);
    b
}

fn line_of(mask: &[u8], at: usize) -> usize {
    mask[..at].iter().filter(|&&c| c == b'\n').count() + 1
}

/// `code[from..to]` as text with all whitespace removed.
fn squeeze(code: &[u8], from: usize, to: usize) -> String {
    String::from_utf8_lossy(&code[from..to])
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect()
}

// ---------------------------------------------------------------------------
// Items, attributes and fields
// ---------------------------------------------------------------------------

/// Trimmed ranges of the comma-separated parts of `mask[from..to]` at depth 0
/// of every bracket, `<..>` of generic types included.
fn split_top_level(mask: &[u8], from: usize, to: usize) -> Vec<(usize, usize)> {
    let mut out = Vec::new();
    let (mut depth, mut start) = (0i32, from);
    for i in from..=to {
        let c = if i == to { b',' } else { mask[i] };
        match c {
            b'(' | b'[' | b'{' | b'<' => depth += 1,
            b')' | b']' | b'}' => depth -= 1,
            b'>' if !matches!(mask.get(i.wrapping_sub(1)), Some(b'-' | b'=')) => depth -= 1,
            b',' if depth == 0 => {
                let s = skip_ws(mask, start).min(i);
                let mut e = i;
                while e > s && mask[e - 1].is_ascii_whitespace() {
                    e -= 1;
                }
                if s < e {
                    out.push((s, e));
                }
                start = i + 1;
            }
            _ => {}
        }
    }
    out
}

/// Splits `s` on commas outside parentheses and quotes.
fn split_args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let (mut depth, mut quoted, mut cur) = (0i32, false, String::new());
    for c in s.chars() {
        match c {
            '"' => quoted = !quoted,
            '(' if !quoted => depth += 1,
            ')' if !quoted => depth -= 1,
            ',' if !quoted && depth == 0 => {
                out.push(std::mem::take(&mut cur));
                continue;
            }
            _ => {}
        }
        cur.push(c);
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

/// The leading identifier of an attribute argument (`rename` of `rename="x"`).
fn key(arg: &str) -> &str {
    arg.split(|c: char| !(c.is_ascii_alphanumeric() || c == '_'))
        .next()
        .unwrap_or("")
}

/// String literal values inside an attribute argument.
fn quoted(arg: &str) -> Vec<&str> {
    arg.split('"').skip(1).step_by(2).collect()
}

/// Arguments of every `#[serde(..)]` among `attrs`.
fn serde_args(attrs: &[String]) -> Vec<String> {
    attrs
        .iter()
        .filter_map(|a| a.strip_prefix("serde(")?.strip_suffix(')'))
        .flat_map(split_args)
        .collect()
}

/// Trait names (last path segment) of every `#[derive(..)]` among `attrs`.
fn derives(attrs: &[String]) -> Vec<String> {
    attrs
        .iter()
        .filter_map(|a| a.strip_prefix("derive(")?.strip_suffix(')'))
        .flat_map(split_args)
        .map(|d| d.rsplit("::").next().unwrap_or("").to_string())
        .collect()
}

/// Attributes (inner text, whitespace removed) and the end of them, read
/// forward from `i`.
fn attrs_from(b: &Blanked, mut i: usize, to: usize) -> (Vec<String>, usize) {
    let mut out = Vec::new();
    loop {
        i = skip_ws(&b.mask, i);
        if i >= to || !b.mask[i..].starts_with(b"#[") {
            return (out, i);
        }
        let Some(close) = close_of(&b.mask, i + 1) else {
            return (out, i);
        };
        out.push(squeeze(&b.code, i + 2, close));
        i = close + 1;
    }
}

/// Attributes written right before the item keyword at `at`, past any
/// `pub` or `pub(..)`.
fn attrs_before(b: &Blanked, at: usize) -> Vec<String> {
    let mut out = Vec::new();
    let mut i = at;
    while let Some(j) = (0..i).rev().find(|&j| !b.mask[j].is_ascii_whitespace()) {
        if b.mask[j] == b']' {
            let Some(open) = open_of(&b.mask, j) else {
                break;
            };
            if open == 0 || b.mask[open - 1] != b'#' {
                break;
            }
            out.push(squeeze(&b.code, open + 1, j));
            i = open - 1;
        } else if b.mask[j] == b')' {
            match open_of(&b.mask, j).and_then(|o| word_before(&b.mask, o)) {
                Some((p, "pub")) => i = p,
                _ => break,
            }
        } else if let Some((p, "pub")) = word_before(&b.mask, j + 1) {
            i = p;
        } else {
            break;
        }
    }
    out.reverse();
    out
}

/// A named field of a struct or of an enum's struct variant.
struct Field {
    name: String,
    attrs: Vec<String>,
    ty: String,
    line: usize,
}

/// The named fields declared in `mask[from..to]` (inside the braces).
fn fields(b: &Blanked, from: usize, to: usize) -> Vec<Field> {
    let mut out = Vec::new();
    for (s, e) in split_top_level(&b.mask, from, to) {
        let (attrs, mut i) = attrs_from(b, s, e);
        if word_at(&b.mask, i) == Some("pub") {
            i = skip_ws(&b.mask, i + 3);
            if b.mask.get(i) == Some(&b'(') {
                i = close_of(&b.mask, i).map_or(e, |c| c + 1);
            }
            i = skip_ws(&b.mask, i);
        }
        if b.mask[i..].starts_with(b"r#") {
            i += 2;
        }
        let Some(name) = word_at(&b.mask, i) else {
            continue;
        };
        let after = skip_ws(&b.mask, i + name.len());
        if b.mask.get(after) != Some(&b':') {
            continue;
        }
        out.push(Field {
            name: name.to_string(),
            attrs,
            ty: squeeze(&b.code, after + 1, e),
            line: line_of(&b.mask, i),
        });
    }
    out
}

/// An enum variant: its attributes, and its fields when it has braces.
struct Variant {
    name: String,
    attrs: Vec<String>,
    fields: Vec<Field>,
}

fn variants(b: &Blanked, from: usize, to: usize) -> Vec<Variant> {
    let mut out = Vec::new();
    for (s, e) in split_top_level(&b.mask, from, to) {
        let (attrs, i) = attrs_from(b, s, e);
        let Some(name) = word_at(&b.mask, i) else {
            continue;
        };
        let after = skip_ws(&b.mask, i + name.len());
        let named = if b.mask.get(after) == Some(&b'{') {
            close_of(&b.mask, after).map_or_else(Vec::new, |c| fields(b, after + 1, c))
        } else {
            Vec::new()
        };
        out.push(Variant {
            name: name.to_string(),
            attrs,
            fields: named,
        });
    }
    out
}

/// A struct or enum declaration.
struct Item {
    is_enum: bool,
    name: String,
    attrs: Vec<String>,
    /// Inside of the `{..}` body; `None` for a tuple or unit struct.
    body: Option<(usize, usize)>,
    line: usize,
}

fn items(b: &Blanked) -> Vec<Item> {
    let mut out = Vec::new();
    for kw in ["struct", "enum"] {
        for p in words(&b.mask, 0, b.mask.len(), kw) {
            let at = skip_ws(&b.mask, p + kw.len());
            let Some(name) = word_at(&b.mask, at) else {
                continue;
            };
            let mut j = skip_ws(&b.mask, at + name.len());
            if b.mask.get(j) == Some(&b'<') {
                let mut depth = 0i32;
                while j < b.mask.len() {
                    match b.mask[j] {
                        b'<' => depth += 1,
                        b'>' if b.mask[j - 1] != b'-' => depth -= 1,
                        _ => {}
                    }
                    j += 1;
                    if depth == 0 {
                        break;
                    }
                }
            }
            let Some(k) = (j..b.mask.len()).find(|&k| matches!(b.mask[k], b'{' | b'(' | b';'))
            else {
                continue;
            };
            let body = if b.mask[k] == b'{' {
                close_of(&b.mask, k).map(|c| (k + 1, c))
            } else {
                None
            };
            out.push(Item {
                is_enum: kw == "enum",
                name: name.to_string(),
                attrs: attrs_before(b, p),
                body,
                line: line_of(&b.mask, p),
            });
        }
    }
    out.sort_by_key(|i| i.line);
    out
}

fn crates_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .expect("crates dir")
        .to_path_buf()
}

/// A file of `iptv-core/src`, CRLF normalised.
fn read_core(rel: &str) -> String {
    let path = crates_dir().join("iptv-core/src").join(rel);
    std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("read {}: {e}", path.display()))
        .replace("\r\n", "\n")
}

// ---------------------------------------------------------------------------
// Xtream wire structs decode leniently
// ---------------------------------------------------------------------------

/// Checks every `Deserialize`-deriving item of `xtream/raw.rs`: each field
/// reads through a `de_*` helper or a `Lenient*` type, and has a default
/// (its own or the struct's). Returns the number of fields seen and the
/// problems found.
fn lenient_wire_problems(src: &str) -> (usize, Vec<String>) {
    let b = parse(src);
    let mut seen = 0;
    let mut problems = Vec::new();
    for item in items(&b) {
        if !derives(&item.attrs).iter().any(|d| d == "Deserialize") {
            continue;
        }
        let name = &item.name;
        let Some((from, to)) = item.body.filter(|_| !item.is_enum) else {
            problems.push(format!(
                "line {}: {name} derives Deserialize but is not a struct with named fields; \
                 an unexpected value would fail the whole response",
                item.line
            ));
            continue;
        };
        let struct_default = serde_args(&item.attrs).iter().any(|a| a == "default");
        for f in fields(&b, from, to) {
            seen += 1;
            let args = serde_args(&f.attrs);
            if args
                .iter()
                .any(|a| a == "skip" || a == "skip_deserializing")
            {
                continue;
            }
            let helper = args.iter().any(|a| {
                key(a) == "deserialize_with" && quoted(a).iter().any(|v| v.starts_with("de_"))
            });
            let lenient = helper || f.ty.starts_with("Lenient");
            let defaulted = struct_default || args.iter().any(|a| key(a) == "default");
            if !lenient {
                problems.push(format!(
                    "line {}: {name}.{} needs deserialize_with = \"de_..\" or a Lenient* type",
                    f.line, f.name
                ));
            }
            if !defaulted {
                problems.push(format!(
                    "line {}: {name}.{} needs #[serde(default)]: a panel that omits it would fail the decode",
                    f.line, f.name
                ));
            }
        }
    }
    (seen, problems)
}

#[test]
fn xtream_wire_fields_all_decode_leniently_with_defaults() {
    let (seen, problems) = lenient_wire_problems(&read_core("xtream/raw.rs"));
    assert!(
        seen > 100,
        "only {seen} wire fields found in xtream/raw.rs; the parser is broken"
    );
    assert!(
        problems.is_empty(),
        "Xtream panels send loose JSON, so every wire field must decode through a \
         lenient helper and default when missing:\n{}",
        problems.join("\n")
    );
}

#[test]
fn the_lenient_wire_check_flags_strict_fields() {
    let src = r#"
#[derive(Debug, Default, Deserialize)]
pub struct RawGood {
    #[serde(default, deserialize_with = "de_opt_string")]
    pub name: Option<String>,
    #[serde(default)]
    pub list: LenientVec<RawGood>,
    /// A doc comment, then a renamed field.
    #[serde(default, rename = "releaseDate", deserialize_with = "de_opt_string")]
    pub release: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(default)]
pub struct RawStructDefault {
    #[serde(deserialize_with = "de_opt_i64")]
    pub id: Option<i64>,
}

#[derive(Debug, Deserialize)]
pub struct RawBad {
    pub plain: Option<String>,
    #[serde(default)]
    pub strict: Option<i64>,
    #[serde(deserialize_with = "de_opt_f64")]
    pub no_default: Option<f64>,
    #[serde(default, deserialize_with = "parse_strict")]
    pub other_helper: Option<String>,
    pub map: std::collections::HashMap<String, Vec<u8>>,
}

#[derive(Debug, Deserialize)]
pub enum RawKind { Live, Movie }

#[derive(Debug, Deserialize)]
pub struct RawTuple(String);

#[derive(Debug, Default)]
pub struct NotWire {
    pub anything: String,
}

#[cfg(test)]
mod tests {
    #[derive(serde::Deserialize)]
    struct Fixture {
        plain: String,
    }
}
"#;
    let (seen, problems) = lenient_wire_problems(src);
    let text = problems.join("\n");
    assert_eq!(seen, 9, "fields seen:\n{text}");
    for flagged in [
        "RawBad.plain needs deserialize_with",
        "RawBad.plain needs #[serde(default)]",
        "RawBad.strict needs deserialize_with",
        "RawBad.no_default needs #[serde(default)]",
        "RawBad.other_helper needs deserialize_with",
        "RawBad.map needs deserialize_with",
        "RawBad.map needs #[serde(default)]",
        "RawKind derives Deserialize",
        "RawTuple derives Deserialize",
    ] {
        assert!(text.contains(flagged), "not flagged: {flagged}\n{text}");
    }
    assert_eq!(problems.len(), 9, "unexpected problems:\n{text}");
}

// ---------------------------------------------------------------------------
// init_all starts the importers first
// ---------------------------------------------------------------------------

/// Modules that register an importer in their `init`.
const IMPORTERS: [&str; 3] = ["m3u", "xtream", "stalker"];

/// Modules whose `init` looks importers up: `sources` schedules the startup
/// refresh, `backup` runs an import while applying a parked restore.
const IMPORTER_USERS: [&str; 2] = ["sources", "backup"];

/// The module names `init_all` passes to `run_init`, in order.
fn init_order(src: &str) -> Vec<String> {
    let b = parse(src);
    let Some(at) = words(&b.mask, 0, b.mask.len(), "fn")
        .into_iter()
        .find(|&p| word_at(&b.mask, skip_ws(&b.mask, p + 2)) == Some("init_all"))
    else {
        return Vec::new();
    };
    let Some(open) = find(&b.mask, b"{", at) else {
        return Vec::new();
    };
    let close = close_of(&b.mask, open).unwrap_or(b.mask.len());
    let mut out = Vec::new();
    for p in words(&b.mask, open, close, "run_init") {
        let paren = skip_ws(&b.mask, p + "run_init".len());
        if b.mask.get(paren) != Some(&b'(') {
            continue;
        }
        let quote = skip_ws(&b.mask, paren + 1);
        if b.mask.get(quote) != Some(&b'"') {
            continue;
        }
        if let Some(end) = find(&b.mask, b"\"", quote + 1) {
            out.push(String::from_utf8_lossy(&b.code[quote + 1..end]).into_owned());
        }
    }
    out
}

fn init_order_problems(order: &[String]) -> Vec<String> {
    let at = |m: &str| order.iter().position(|o| o == m);
    let mut problems = Vec::new();
    for m in IMPORTERS.iter().chain(IMPORTER_USERS.iter()) {
        if at(m).is_none() {
            problems.push(format!("init_all no longer starts `{m}`"));
        }
    }
    for imp in IMPORTERS {
        for user in IMPORTER_USERS {
            if let (Some(i), Some(u)) = (at(imp), at(user)) {
                if i > u {
                    problems.push(format!(
                        "`{imp}` starts after `{user}`, which needs its importer registered"
                    ));
                }
            }
        }
    }
    problems
}

#[test]
fn init_all_registers_importers_before_sources_and_backup_start() {
    let order = init_order(&read_core("rpc/mod.rs"));
    assert!(
        order.len() > 10,
        "only {order:?} found in init_all; the parser is broken"
    );
    let problems = init_order_problems(&order);
    assert!(
        problems.is_empty(),
        "init_all order {order:?}:\n{}",
        problems.join("\n")
    );
}

#[test]
fn the_init_order_check_flags_a_late_importer() {
    let src = r#"
pub async fn init_all(state: Arc<AppState>) -> CoreResult<()> {
    run_init("m3u", crate::m3u::init(state.clone())).await;
    // run_init("stalker", crate::stalker::init(state.clone())).await;
    run_init("sources", crate::sources::init(state.clone())).await;
    run_init("xtream", crate::xtream::init(state.clone())).await;
    run_init("backup", crate::backup::init(state.clone())).await;
    run_init("stalker", crate::stalker::init(state.clone())).await;
    Ok(())
}
"#;
    let order = init_order(src);
    assert_eq!(order, ["m3u", "sources", "xtream", "backup", "stalker"]);
    let problems = init_order_problems(&order);
    assert_eq!(problems.len(), 3, "{problems:?}");
    assert!(problems[0].contains("`xtream` starts after `sources`"));

    let missing = init_order_problems(&["m3u".into(), "xtream".into(), "sources".into()]);
    assert_eq!(
        missing,
        [
            "init_all no longer starts `stalker`",
            "init_all no longer starts `backup`"
        ]
    );
}

// ---------------------------------------------------------------------------
// Wire structs use camelCase field names
// ---------------------------------------------------------------------------

/// A wire name as the UI expects it: starts lowercase, no `_` or `-`.
fn is_camel(name: &str) -> bool {
    name.starts_with(|c: char| c.is_ascii_lowercase())
        && name.chars().all(|c| c.is_ascii_alphanumeric())
}

/// True when the `key` arguments of `args` exist and all say camelCase.
fn renames_all_camel(args: &[String], key_name: &str) -> bool {
    let values: Vec<&str> = args
        .iter()
        .filter(|a| key(a) == key_name)
        .flat_map(|a| quoted(a))
        .collect();
    !values.is_empty() && values.iter().all(|v| *v == "camelCase")
}

/// The wire-name problem of one field, if any.
fn field_problem(f: &Field, camel_all: bool) -> Option<String> {
    let args = serde_args(&f.attrs);
    let keys: Vec<&str> = args.iter().map(|a| key(a)).collect();
    let skipped = keys.contains(&"skip")
        || (keys.contains(&"skip_serializing") && keys.contains(&"skip_deserializing"));
    if skipped || keys.contains(&"flatten") {
        return None;
    }
    if let Some(rename) = args.iter().find(|a| key(a) == "rename") {
        let bad: Vec<&str> = quoted(rename)
            .into_iter()
            .filter(|v| !is_camel(v))
            .collect();
        return (!bad.is_empty()).then(|| format!("renamed to {bad:?}"));
    }
    (!camel_all && !is_camel(&f.name)).then(|| "goes out in snake_case".to_string())
}

/// Checks the field names of every serde-deriving struct and enum struct
/// variant of one source file. Returns the number of fields seen and the
/// problems found.
fn camel_case_problems(file: &str, src: &str) -> (usize, Vec<String>) {
    let b = parse(src);
    let mut seen = 0;
    let mut problems = Vec::new();
    let mut report = |item: &str, f: &Field, problem: Option<String>| {
        if let Some(p) = problem {
            problems.push(format!("{file}:{}: {item}.{} {p}", f.line, f.name));
        }
    };
    for item in items(&b) {
        let d = derives(&item.attrs);
        if !d.iter().any(|t| t == "Serialize" || t == "Deserialize") {
            continue;
        }
        let Some((from, to)) = item.body else {
            continue;
        };
        let args = serde_args(&item.attrs);
        if item.is_enum {
            let fields_camel = renames_all_camel(&args, "rename_all_fields");
            for v in variants(&b, from, to) {
                let camel = fields_camel || renames_all_camel(&serde_args(&v.attrs), "rename_all");
                for f in &v.fields {
                    seen += 1;
                    report(
                        &format!("{}::{}", item.name, v.name),
                        f,
                        field_problem(f, camel),
                    );
                }
            }
        } else {
            let camel = renames_all_camel(&args, "rename_all");
            for f in fields(&b, from, to) {
                seen += 1;
                report(&item.name, &f, field_problem(&f, camel));
            }
        }
    }
    (seen, problems)
}

/// Every `.rs` file under `dir`, as paths relative to `root` with `/`.
fn rs_files(root: &Path, dir: &Path, out: &mut Vec<String>) {
    let mut entries: Vec<PathBuf> = std::fs::read_dir(dir)
        .unwrap_or_else(|e| panic!("read {}: {e}", dir.display()))
        .map(|e| e.expect("dir entry").path())
        .collect();
    entries.sort();
    for p in entries {
        if p.is_dir() {
            rs_files(root, &p, out);
        } else if p.extension().is_some_and(|x| x == "rs") {
            let rel = p.strip_prefix(root).expect("under root");
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
    }
}

/// Files of `iptv-core/src` whose serde types mirror a format the app does
/// not choose, so their snake_case names are the provider's: (file, reason).
/// Every other serde type can reach the UI (RPC args and results, events,
/// stored settings), so the scan covers all other files.
const PROVIDER_FORMATS: [(&str, &str); 2] = [
    (
        "xtream/raw.rs",
        "Xtream panels' player_api.php answers, decoded with the panels' names",
    ),
    ("tmdb/raw.rs", "TMDB API answers, decoded with TMDB's names"),
];

#[test]
fn wire_structs_name_their_fields_in_camel_case() {
    let root = crates_dir().join("iptv-core/src");
    let mut files = Vec::new();
    rs_files(&root, &root, &mut files);
    assert!(files.len() > 100, "only {files:?} found");
    let mut seen = 0;
    let mut problems = Vec::new();
    for file in &files {
        let (n, p) = camel_case_problems(file, &read_core(file));
        seen += n;
        if PROVIDER_FORMATS.iter().any(|(f, _)| f == file) {
            assert!(
                !p.is_empty(),
                "{file} is exempt as a provider format but has no snake_case \
                 serde field left; drop it from PROVIDER_FORMATS"
            );
            continue;
        }
        problems.extend(p);
    }
    for (f, _) in PROVIDER_FORMATS {
        assert!(files.iter().any(|x| x == f), "{f} no longer exists");
    }
    assert!(
        seen > 1000,
        "only {seen} serde fields found; the parser is broken"
    );
    assert!(
        problems.is_empty(),
        "the UI reads camelCase. Add #[serde(rename_all = \"camelCase\")] (or \
         rename_all_fields on an enum) or a camelCase rename:\n{}",
        problems.join("\n")
    );
}

#[test]
fn the_camel_case_check_flags_snake_case_wire_fields() {
    let src = r#"
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Good {
    pub source_id: String,
    #[serde(rename = "ref")]
    pub item_ref: ItemRef,
    #[serde(flatten)]
    pub brief: Brief,
    pub r#type: String,
}

#[derive(Serialize)]
pub struct SingleWords {
    pub id: String,
    pub items: Vec<String>,
    #[serde(rename = "ref")]
    pub item_ref: ItemRef,
}

#[derive(Debug, Deserialize)]
pub struct MissingRenameAll {
    pub source_id: String,
    pub(crate) content_type: String,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "snake_case")]
pub struct WrongRenameAll {
    pub item_id: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BadRename {
    #[serde(rename = "item_id")]
    pub id: String,
    #[serde(skip)]
    pub cache_key: String,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Event {
    SourceChanged { source_id: String },
    #[serde(rename_all = "camelCase")]
    ItemChanged { item_id: String },
    Plain,
    Tuple(String),
}

#[derive(Serialize)]
#[serde(rename_all = "kebab-case", rename_all_fields = "camelCase")]
pub enum Fine {
    Moved { from_id: String, to_id: String },
}

pub struct NotSerde {
    pub snake_name: String,
}

#[cfg(test)]
mod tests {
    #[derive(serde::Serialize)]
    struct Fixture {
        snake_name: String,
    }
}
"#;
    let (seen, problems) = camel_case_problems("model.rs", src);
    let text = problems.join("\n");
    assert_eq!(seen, 17, "fields seen:\n{text}");
    for flagged in [
        "MissingRenameAll.source_id goes out in snake_case",
        "MissingRenameAll.content_type goes out in snake_case",
        "WrongRenameAll.item_id goes out in snake_case",
        "BadRename.id renamed to [\"item_id\"]",
        "Event::SourceChanged.source_id goes out in snake_case",
    ] {
        assert!(text.contains(flagged), "not flagged: {flagged}\n{text}");
    }
    assert_eq!(problems.len(), 5, "unexpected problems:\n{text}");
}

// ---------------------------------------------------------------------------
// The M3U remap covers every table that stores item ids
// ---------------------------------------------------------------------------

/// Tables that hold a source and an item id but are not in `REF_TABLES`.
const NOT_REMAPPED: [(&str, &str); 2] = [
    (
        "items",
        "the catalog itself: the import rewrites these rows",
    ),
    (
        "vod_source_pins",
        "keyed by match key, not content type; remap.rs moves it in its own statement",
    ),
];

/// The table names listed in `REF_TABLES` of `m3u/remap.rs`.
fn ref_tables(src: &str) -> Vec<String> {
    let b = parse(src);
    let Some(at) = words(&b.mask, 0, b.mask.len(), "REF_TABLES")
        .into_iter()
        .find(|&p| matches!(word_before(&b.mask, p), Some((_, "const"))))
    else {
        return Vec::new();
    };
    let Some(eq) = find(&b.mask, b"=", at) else {
        return Vec::new();
    };
    let Some(open) = find(&b.mask, b"[", eq) else {
        return Vec::new();
    };
    let close = close_of(&b.mask, open).unwrap_or(open);
    let text = String::from_utf8_lossy(&b.code[open..close]).into_owned();
    quoted(&text).into_iter().map(str::to_string).collect()
}

/// Every table of a freshly migrated database with its column names.
fn schema_tables() -> Vec<(String, Vec<String>)> {
    let mut conn = rusqlite::Connection::open_in_memory().expect("in-memory database");
    iptv_core::db::configure(&mut conn).expect("configure");
    iptv_core::db::migrate(&mut conn).expect("migrate");
    let names: Vec<String> = conn
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
        .unwrap()
        .query_map([], |r| r.get(0))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap();
    names
        .into_iter()
        .map(|t| {
            let cols: Vec<String> = conn
                .prepare("SELECT name FROM pragma_table_info(?1)")
                .unwrap()
                .query_map([&t], |r| r.get(0))
                .unwrap()
                .collect::<Result<_, _>>()
                .unwrap();
            (t, cols)
        })
        .collect()
}

/// Tables storing a source's item ids (`source_id` with `item_id`, or with
/// `target_id` as parental locks do) must be in `refs` or [`NOT_REMAPPED`];
/// every entry of `refs` must be such a table.
fn remap_problems(schema: &[(String, Vec<String>)], refs: &[String]) -> Vec<String> {
    let holds_ids = |cols: &[String]| {
        let has = |c: &str| cols.iter().any(|x| x == c);
        has("source_id") && (has("item_id") || has("target_id"))
    };
    let mut problems = Vec::new();
    for (table, cols) in schema {
        let listed = refs.contains(table) || NOT_REMAPPED.iter().any(|(t, _)| t == table);
        if holds_ids(cols) && !listed {
            problems.push(format!(
                "table `{table}` stores item ids per source but is not in REF_TABLES; \
                 an M3U re-import that changes ids would orphan its rows"
            ));
        }
    }
    for r in refs {
        match schema.iter().find(|(t, _)| t == r) {
            None => problems.push(format!("REF_TABLES lists `{r}`, which is not a table")),
            Some((_, cols)) if !holds_ids(cols) || !cols.iter().any(|c| c == "content_type") => {
                problems.push(format!(
                    "REF_TABLES lists `{r}`, which lacks source_id, content_type or an item id"
                ))
            }
            Some(_) => {}
        }
    }
    for (t, _) in NOT_REMAPPED {
        if !schema.iter().any(|(s, c)| s == t && holds_ids(c)) {
            problems.push(format!(
                "`{t}` is exempt from the remap but no longer stores item ids"
            ));
        }
    }
    problems
}

#[test]
fn m3u_remap_covers_every_table_that_stores_item_ids() {
    let refs = ref_tables(&read_core("m3u/remap.rs"));
    assert!(
        refs.len() > 5,
        "only {refs:?} found in REF_TABLES; the parser is broken"
    );
    let problems = remap_problems(&schema_tables(), &refs);
    assert!(problems.is_empty(), "{}", problems.join("\n"));
}

#[test]
fn the_remap_check_flags_a_missing_table() {
    let src = r#"
/// Tables keyed by `(source_id, content_type, item_id)`.
const REF_TABLES: [&str; 2] = [
    "favorites",
    // "recent",
    "ghost",
];
"#;
    let refs = ref_tables(src);
    assert_eq!(refs, ["favorites", "ghost"]);
    let cols = |c: &[&str]| c.iter().map(|s| s.to_string()).collect::<Vec<_>>();
    let schema = vec![
        (
            "favorites".to_string(),
            cols(&["source_id", "content_type", "item_id"]),
        ),
        (
            "recent".to_string(),
            cols(&["source_id", "content_type", "item_id", "at"]),
        ),
        (
            "locks".to_string(),
            cols(&["source_id", "content_type", "target_id"]),
        ),
        ("sources".to_string(), cols(&["id", "name"])),
        (
            "items".to_string(),
            cols(&["source_id", "content_type", "item_id"]),
        ),
        ("vod_source_pins".to_string(), cols(&["match_key"])),
    ];
    let problems = remap_problems(&schema, &refs);
    let text = problems.join("\n");
    for flagged in [
        "table `recent` stores item ids",
        "table `locks` stores item ids",
        "REF_TABLES lists `ghost`",
        "`vod_source_pins` is exempt",
    ] {
        assert!(text.contains(flagged), "not flagged: {flagged}\n{text}");
    }
    assert_eq!(problems.len(), 4, "unexpected problems:\n{text}");
}

// ---------------------------------------------------------------------------
// The long-read timeout outlasts the playlist header deadline
// ---------------------------------------------------------------------------

/// The values of every non-test `PLAYLIST_HEADER_TIMEOUT` const in `src`,
/// read from its `Duration::from_secs(..)` or `from_millis(..)`.
fn playlist_header_timeouts(src: &str) -> Vec<Option<Duration>> {
    let b = parse(src);
    let mut out = Vec::new();
    for p in words(&b.mask, 0, b.mask.len(), "PLAYLIST_HEADER_TIMEOUT") {
        if !matches!(word_before(&b.mask, p), Some((_, "const"))) {
            continue;
        }
        let end = find(&b.mask, b";", p).unwrap_or(b.mask.len());
        out.push(find(&b.mask[..end], b"=", p).and_then(|eq| duration_in(&b, eq, end)));
    }
    out
}

/// The `Duration::from_secs(N)` or `from_millis(N)` written in `[from, to)`.
fn duration_in(b: &Blanked, from: usize, to: usize) -> Option<Duration> {
    for (unit, scale) in [("from_secs", 1000u64), ("from_millis", 1)] {
        if let Some(&at) = words(&b.mask, from, to, unit).first() {
            let open = find(&b.mask, b"(", at)?;
            let close = close_of(&b.mask, open)?;
            let n: u64 = squeeze(&b.code, open + 1, close)
                .replace('_', "")
                .parse()
                .ok()?;
            return Some(Duration::from_millis(n * scale));
        }
    }
    None
}

/// Why `long_read` does not outlast the playlist header deadline in `src`.
fn header_timeout_problem(long_read: Duration, src: &str) -> Option<String> {
    match playlist_header_timeouts(src).as_slice() {
        [Some(header)] if long_read > *header => None,
        [Some(header)] => Some(format!(
            "LONG_READ_TIMEOUT ({long_read:?}) must be longer than \
             PLAYLIST_HEADER_TIMEOUT ({header:?})"
        )),
        other => Some(format!(
            "expected one non-test PLAYLIST_HEADER_TIMEOUT written with \
             Duration::from_secs or from_millis, found {other:?}"
        )),
    }
}

#[test]
fn long_read_timeout_outlasts_the_playlist_header_deadline() {
    let problem = header_timeout_problem(
        iptv_core::http::LONG_READ_TIMEOUT,
        &read_core("m3u/importer.rs"),
    );
    assert!(problem.is_none(), "{}", problem.unwrap_or_default());
}

#[test]
fn the_header_timeout_check_reads_the_shipped_value() {
    let src = |secs: &str| {
        format!(
            "#[cfg(not(test))]\npub(crate) const PLAYLIST_HEADER_TIMEOUT: std::time::Duration = \
             std::time::Duration::from_secs({secs});\n#[cfg(test)]\npub(crate) const \
             PLAYLIST_HEADER_TIMEOUT: std::time::Duration =\n    \
             std::time::Duration::from_millis(1500);\nfn f() {{ let _ = PLAYLIST_HEADER_TIMEOUT; }}\n"
        )
    };
    let long = Duration::from_secs(150);
    assert_eq!(
        playlist_header_timeouts(&src("120")),
        [Some(Duration::from_secs(120))]
    );
    assert_eq!(header_timeout_problem(long, &src("120")), None);
    assert!(header_timeout_problem(long, &src("150")).is_some());
    assert!(header_timeout_problem(long, &src("1_000")).is_some());
    assert!(header_timeout_problem(long, &src("HEADER_SECS")).is_some());
    assert!(header_timeout_problem(long, "const OTHER: u8 = 1;").is_some());
}
