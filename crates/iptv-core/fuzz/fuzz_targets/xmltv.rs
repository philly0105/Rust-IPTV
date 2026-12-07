#![no_main]
//! Any bytes through the XMLTV parser: no panic, and every programme has
//! stop > start inside the window.

use iptv_core::epg::xmltv::{parse, Window, XmltvItem};
use libfuzzer_sys::fuzz_target;

fuzz_target!(|data: &[u8]| {
    let _ = parse(data, Window::unbounded(), &mut |item| {
        if let XmltvItem::Programme(p) = item {
            assert!(p.stop > p.start);
        }
        Ok(())
    });
});
