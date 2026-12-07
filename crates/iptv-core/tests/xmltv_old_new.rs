//! The XMLTV parser after the parse speed-up must give exactly what the
//! parser before it gave: the same items, stats and errors, on generated
//! XMLTV-like documents and on random bytes, under default and small limits.
//! The old parser is a copy kept in `support/xmltv_old.rs`.

#[path = "../benches/common/mod.rs"]
mod common;
#[path = "support/xmltv_old.rs"]
mod old;

use iptv_core::epg::xmltv;
use proptest::prelude::*;

/// Pieces documents are made of: structure, attributes, entities in every
/// form quick-xml splits out, whitespace runs, CDATA, comments, odd tags.
const PIECES: &[&str] = &[
    "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
    "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?>",
    "<!DOCTYPE tv SYSTEM \"xmltv.dtd\">",
    "<!DOCTYPE tv [<!ENTITY x \"a>b\">]>",
    "<tv>",
    "</tv>",
    "<channel id=\"a\">",
    "<channel id=\" b &amp; c \">",
    "<channel id=''>",
    "</channel>",
    "<display-name lang=\"en\">",
    "</display-name>",
    "<icon src=\"http://h/i.png\"/>",
    "<icon src='http://h/&amp;j.png' />",
    "<programme start=\"20231114221320 +0000\" stop=\"20231114231320 +0000\" channel=\"a\">",
    "<programme channel=\"a\" start=\"20231114231320 +0000\">",
    "<programme start=\"20231114221320\" channel=\"b\" channel=\"a\" stop=\"2023111423\">",
    "<programme stop=\"x\" start=\"20231114 utc\" channel=\" a \">",
    "<programme start=\"20231115\" channel=\"a\"/>",
    "<x:programme x:start=\"20231114221320 +0100\" x:channel=\"a\">",
    "</programme>",
    "<title>",
    "<title lang=\"en\">",
    "</title>",
    "<desc>",
    "</desc>",
    "<category>",
    "</category>",
    "<episode-num system=\"xmltv_ns\">1.2.</episode-num>",
    "<![CDATA[",
    "]]>",
    "<!--",
    "-->",
    "<?pi x?>",
    "<br>",
    "</b>",
    "<a><a>",
    "&amp;",
    "&lt;",
    "&gt;",
    "&quot;",
    "&apos;",
    "&nbsp;",
    "&eacute;",
    "&hellip;",
    "&#233;",
    "&#x41;",
    "&#X1F600;",
    "&#0;",
    "&#9999999999;",
    "&#;",
    "&;",
    "&bogus;",
    "&averyveryveryverylongentitynamethatispast32;",
    "&abcdefghijklmnopqrstuvwxyz012345;",
    "&abcdefghijklmnopqrstuvwxyz0123456;",
    "& ",
    "&",
    "&amp",
    "Tom & Jerry",
    "&amp;amp;",
    "Programme",
    "News",
    "caf\u{e9}",
    "\u{a0}",
    "\u{3000}",
    "\u{feff}",
    " ",
    "  ",
    "\n",
    "\t",
    "\r\n",
    "\x0b",
    "\"",
    "'",
    "<",
    ">",
    "/>",
];

fn doc() -> impl Strategy<Value = Vec<u8>> {
    let piece = prop_oneof![
        8 => proptest::sample::select(PIECES).prop_map(|s| s.as_bytes().to_vec()),
        1 => "[a-z &;#<>\"' \n]{0,40}".prop_map(String::into_bytes),
        // Long text, to pass the title / short / desc caps.
        1 => (proptest::sample::select(&["ab ", "\u{e9}\u{e9}", "x&amp;", "\u{a0}y"][..]), 100usize..700)
            .prop_map(|(s, n)| s.repeat(n).into_bytes()),
        // Raw high bytes, for the UTF-8 / Latin-1 decoding.
        1 => proptest::collection::vec(0x80u8..=0xff, 1..4),
    ];
    let body = proptest::collection::vec(piece, 0..80).prop_map(|v| v.concat());
    (any::<bool>(), body).prop_map(|(wrap, body)| {
        if wrap {
            [&b"<tv>"[..], &body, b"</tv>"].concat()
        } else {
            body
        }
    })
}

/// Pieces of field text: words, entities, whitespace, CDATA, comments, tags.
const TEXT: &[&str] = &[
    "Programme",
    "News",
    "a",
    " ",
    "  ",
    "\n",
    "\t",
    "\r\n",
    "\x0b",
    "\u{a0}",
    "\u{3000}",
    "caf\u{e9}",
    "&amp;",
    "&lt;",
    "&quot;",
    "&nbsp;",
    "&eacute;",
    "&Eacute;",
    "&#233;",
    "&#x41;",
    "&#X1F600;",
    "&#0;",
    "&#9999999999;",
    "&#;",
    "&;",
    "&bogus;",
    "&amp",
    "& ",
    "&",
    "&averyveryveryverylongentitynamethatispast32;",
    "&abcdefghijklmnopqrstuvwxyz012345;",
    "&abcdefghijklmnopqrstuvwxyz0123456;",
    "<![CDATA[x <b>y</b> &amp;]]>",
    "<![CDATA[]]>",
    "<!-- c -->",
    "<br>",
    "</b>",
    "<i/>",
    "<?pi x?>",
    ";",
    "#",
];

fn field_text() -> impl Strategy<Value = Vec<u8>> {
    let piece = prop_oneof![
        10 => proptest::sample::select(TEXT).prop_map(|s| s.as_bytes().to_vec()),
        1 => (proptest::sample::select(&["ab ", "\u{e9}\u{e9}", "x&amp;", "\u{a0}y", "&#233;"][..]), 50usize..1500)
            .prop_map(|(s, n)| s.repeat(n).into_bytes()),
        1 => proptest::collection::vec(0x80u8..=0xff, 1..4),
    ];
    proptest::collection::vec(piece, 0..10).prop_map(|v| v.concat())
}

fn tagged(tag: &'static str) -> impl Strategy<Value = Vec<u8>> {
    (any::<bool>(), field_text()).prop_map(move |(lang, text)| {
        let open = if lang {
            format!("<{tag} lang=\"en\">")
        } else {
            format!("<{tag}>")
        };
        [open.as_bytes(), &text, format!("</{tag}>").as_bytes()].concat()
    })
}

fn channel() -> impl Strategy<Value = Vec<u8>> {
    let id = proptest::sample::select(&["a", "b", " a ", "", "x&amp;y", "c&#233;"][..]);
    let child = prop_oneof![
        3 => tagged("display-name"),
        1 => proptest::sample::select(&["<icon src=\"http://h/i.png\"/>", "<icon src=''/>", "<url>u</url>"][..])
            .prop_map(|s| s.as_bytes().to_vec()),
    ];
    (id, proptest::collection::vec(child, 0..4)).prop_map(|(id, kids)| {
        [
            format!("<channel id=\"{id}\">").as_bytes(),
            &kids.concat(),
            b"</channel>",
        ]
        .concat()
    })
}

fn programme() -> impl Strategy<Value = Vec<u8>> {
    let attrs = proptest::sample::select(
        &[
            "start=\"20231114221320 +0000\" stop=\"20231114231320 +0000\" channel=\"a\"",
            "channel=\"a\" start=\"20231114231320 +0000\"",
            "channel=\"b\" start=\"20231114200000\"",
            "start=\"20231114221320\" channel=\"b\" channel=\"a\" stop=\"2023111423\"",
            "stop=\"x\" start=\"20231114 utc\" channel=\" a \"",
            "start=\"20231115\" start=\"20231116\" channel=\"a\" stop=\"20231117\"",
            "x:start=\"20231114221320 +0100\" x:channel=\"a\"",
            "start='20231114221320 EST' channel='a&amp;b'",
            "channel=\"a\"",
        ][..],
    );
    let child = prop_oneof![
        3 => tagged("title"),
        2 => tagged("desc"),
        2 => tagged("category"),
        1 => proptest::sample::select(&["<icon src=\"http://h/p.jpg\"/>", "<episode-num>1.2.</episode-num>", "<sub-title>s</sub-title>"][..])
            .prop_map(|s| s.as_bytes().to_vec()),
    ];
    (attrs, proptest::collection::vec(child, 0..6)).prop_map(|(attrs, kids)| {
        [
            format!("<programme {attrs}>").as_bytes(),
            &kids.concat(),
            b"</programme>",
        ]
        .concat()
    })
}

/// A `<tv>` of channels and programmes with random field text, with some
/// loose pieces between elements.
fn structured() -> impl Strategy<Value = Vec<u8>> {
    let element = prop_oneof![
        2 => channel(),
        4 => programme(),
        1 => proptest::sample::select(PIECES).prop_map(|s| s.as_bytes().to_vec()),
    ];
    let decl = proptest::sample::select(
        &[
            "",
            "<?xml version=\"1.0\" encoding=\"UTF-8\"?>",
            "<?xml version=\"1.0\" encoding=\"ISO-8859-1\"?>",
        ][..],
    );
    (
        decl,
        proptest::collection::vec(element, 0..12),
        any::<bool>(),
    )
        .prop_map(|(decl, elements, close)| {
            let close: &[u8] = if close { b"</tv>" } else { b"" };
            [decl.as_bytes(), b"<tv>", &elements.concat(), close].concat()
        })
}

fn random_bytes() -> impl Strategy<Value = Vec<u8>> {
    proptest::collection::vec(
        proptest::sample::select(&b"<>/!?[]-\"'=&;# \ntvchanelprogmidsx\xe9"[..]),
        0..400,
    )
}

/// Debug text of everything the old parser hands out and returns.
fn run_old(input: &[u8], window: old::Window, max_doc: u64, max_node: usize) -> String {
    let mut out = Vec::new();
    let r = old::parse_with_limits(input, window, max_doc, max_node, &mut |item| {
        out.push(format!("{item:?}"));
        Ok(())
    });
    format!("{out:?}\n{:?}", r.map_err(|e| e.to_string()))
}

fn run_new(input: &[u8], window: xmltv::Window, max_doc: u64, max_node: usize) -> String {
    let mut out = Vec::new();
    let r = xmltv::parse_with_limits(input, window, max_doc, max_node, &mut |item| {
        out.push(format!("{item:?}"));
        Ok(())
    });
    format!("{out:?}\n{:?}", r.map_err(|e| e.to_string()))
}

fn same(input: &[u8], limits: (u64, usize), windowed: bool) -> Result<(), TestCaseError> {
    let (max_doc, max_node) = limits;
    let now = 1_700_000_000;
    let (ow, nw) = if windowed {
        (old::Window::around(now), xmltv::Window::around(now))
    } else {
        (old::Window::unbounded(), xmltv::Window::unbounded())
    };
    let a = run_old(input, ow, max_doc, max_node);
    let b = run_new(input, nw, max_doc, max_node);
    prop_assert_eq!(a, b, "input: {:?}", String::from_utf8_lossy(input));
    Ok(())
}

fn limits() -> impl Strategy<Value = (u64, usize)> {
    prop_oneof![
        Just((xmltv::MAX_DOCUMENT_BYTES, xmltv::MAX_NODE_BYTES)),
        Just((xmltv::MAX_DOCUMENT_BYTES, 16)),
        Just((xmltv::MAX_DOCUMENT_BYTES, 64)),
        Just((xmltv::MAX_DOCUMENT_BYTES, 700)),
        Just((300, xmltv::MAX_NODE_BYTES)),
    ]
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 2048, ..ProptestConfig::default() })]

    #[test]
    fn generated_documents(input in doc(), limits in limits(), windowed in any::<bool>()) {
        same(&input, limits, windowed)?;
    }

    #[test]
    fn structured_documents(input in structured(), limits in limits(), windowed in any::<bool>()) {
        same(&input, limits, windowed)?;
    }

    #[test]
    fn random_byte_soup(input in random_bytes(), limits in limits()) {
        same(&input, limits, false)?;
    }
}

/// The benchmark's guide, a fixture and a few hand-made edge cases.
#[test]
fn fixtures_match() {
    let fixture = iptv_fixtures::sample_xmltv().as_bytes().to_vec();
    let cases: Vec<Vec<u8>> = vec![
        fixture,
        common::xmltv(40, 2, 1_700_000_000),
        b"<tv><channel id=\"a\"><display-name>A &amp; B &#233; &bogus; &;</display-name></channel>\
          <programme start=\"20231114221320 +0000\" channel=\"a\"><title>T&quot;x&quot;</title>\
          <desc><![CDATA[x <b>y</b>]]> &hellip;\n\t z</desc></programme></tv>"
            .to_vec(),
    ];
    for c in &cases {
        for limits in [
            (xmltv::MAX_DOCUMENT_BYTES, xmltv::MAX_NODE_BYTES),
            (xmltv::MAX_DOCUMENT_BYTES, 16),
        ] {
            same(c, limits, false).unwrap();
        }
    }
}
