//! Channel, movie and series search over a large catalog: 100k channels
//! and 200k VOD titles (150k movies, 50k series), names in Latin,
//! Cyrillic, Arabic, Greek, CJK, Devanagari and Turkish.
//!
//! Run: `cargo bench -p iptv-core --bench search`

mod common;

use criterion::{criterion_group, criterion_main, Criterion};
use serde_json::{json, Value};
use std::time::Duration;

const CHANNELS: usize = 100_000;
const MOVIES: usize = 150_000;
const SERIES: usize = 50_000;

/// The Search page's queries (`catalog.search`, three lists of up to 61).
const GLOBAL: [(&str, &str); 12] = [
    ("sky", "sky"),
    ("sports", "sports"),
    ("th_broad", "th"),
    ("the_broad", "the"),
    ("a_one_letter", "a"),
    ("two_words", "sky sports"),
    ("cyrillic", "первый"),
    ("arabic", "الجزيرة"),
    ("cjk", "中央"),
    ("greek", "Οδύσσεια"),
    ("substring", "rchard"),
    ("no_hits", "zzzz"),
];

fn bench(c: &mut Criterion) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let env = rt.block_on(async {
        let env = common::env().await;
        common::seed(&env.state, CHANNELS, MOVIES, SERIES).await;
        env
    });
    // Searches build the in-memory index in the background after a catalog
    // change and use SQL until it is ready; the cases below time the ready
    // index, `search_index/build` the build.
    let prepare = || {
        rt.block_on(
            env.state
                .db_call(|c| iptv_core::catalog::prepare_search_index(c)),
        )
        .unwrap()
    };
    assert!(prepare(), "search index not built");
    let router = iptv_core::rpc::build_router();
    let call = |method: &str, args: Value| {
        rt.block_on(router.dispatch(env.state.clone(), method, args))
            .unwrap_or_else(|e| panic!("{method}: {e:?}"))
    };

    let mut g = c.benchmark_group("search");
    g.sample_size(20)
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(3));
    for (name, q) in GLOBAL {
        let args = json!({"query": q, "limit": 61});
        g.bench_function(format!("catalog.search/{name}"), |b| {
            b.iter(|| call("catalog.search", args.clone()))
        });
    }
    // The Live TV list's own search box: one source's channels.
    for (name, q) in [("sky", "sky"), ("broad_s", "s"), ("cyrillic", "канал")] {
        let args = json!({"sourceId": "live", "query": {"search": q, "limit": 100}});
        g.bench_function(format!("catalog.channels/{name}"), |b| {
            b.iter(|| call("catalog.channels", args.clone()))
        });
    }
    // The Movies grid's search box.
    for (name, q) in [("blue", "blue"), ("broad_the", "the")] {
        let args = json!({"sourceId": "vod", "query": {"search": q, "limit": 60}});
        g.bench_function(format!("catalog.movies/{name}"), |b| {
            b.iter(|| call("catalog.movies", args.clone()))
        });
    }
    g.finish();

    let mut g = c.benchmark_group("search_index");
    g.sample_size(10)
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(10));
    g.bench_function("build", |b| b.iter(|| assert!(prepare())));
    g.finish();
}

criterion_group!(benches, bench);
criterion_main!(benches);
