#![no_main]
//! Any bytes through the streaming M3U reader: no panic, and every entry has
//! a non-empty trimmed name and url (url cut at `|`).

use iptv_core::m3u::parser::M3uReader;
use libfuzzer_sys::fuzz_target;
use std::io::BufReader;

fuzz_target!(|data: &[u8]| {
    let mut reader = M3uReader::new(BufReader::with_capacity(7, data));
    let mut n = 0u64;
    for e in reader.by_ref() {
        n += 1;
        assert!(!e.name.is_empty() && e.name.trim() == e.name);
        assert!(!e.url.is_empty() && e.url.trim() == e.url && !e.url.contains('|'));
    }
    assert_eq!(reader.stats().entries, n);
});
