//! XMLTV guide loading, from the parser alone to the full refresh a user
//! waits for (parse, staging, swap, search index, checkpoint), for a plain
//! and a gzipped file of 2,000 channels over 7 days.
//!
//! Run: `cargo bench -p iptv-core --bench epg_load`

mod common;

use criterion::{criterion_group, criterion_main, BatchSize, Criterion, Throughput};
use iptv_core::epg::{fetch, xmltv};
use iptv_core::{AppState, NoopSink};
use std::hint::black_box;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

const CHANNELS: usize = 2_000;
const DAYS: i64 = 7;

struct Files {
    _dir: tempfile::TempDir,
    plain: PathBuf,
    gz: PathBuf,
    bytes: u64,
}

fn files() -> Files {
    let now = chrono::Utc::now().timestamp();
    let xml = common::xmltv(CHANNELS, DAYS, now);
    let dir = tempfile::tempdir().unwrap();
    let plain = dir.path().join("guide.xml");
    let gz = dir.path().join("guide.xml.gz");
    std::fs::write(&plain, &xml).unwrap();
    std::fs::write(&gz, common::gzip(&xml)).unwrap();
    Files {
        _dir: dir,
        plain,
        gz,
        bytes: xml.len() as u64,
    }
}

/// Parsing only: the file opened as an ingest opens it (gzip decoded on the
/// fly), every channel and programme handed to a sink that drops it.
fn parse(c: &mut Criterion, f: &Files) {
    let mut g = c.benchmark_group("epg_parse");
    g.sample_size(10).measurement_time(Duration::from_secs(20));
    g.throughput(Throughput::Bytes(f.bytes));
    for (name, path) in [("plain", &f.plain), ("gzip", &f.gz)] {
        g.bench_function(format!("{name}/{CHANNELS}x{DAYS}d"), |b| {
            b.iter(|| {
                let reader = fetch::open_reader(path).unwrap();
                let mut n = 0u64;
                let stats = xmltv::parse(reader, xmltv::Window::unbounded(), &mut |item| {
                    n += 1;
                    black_box(item);
                    Ok(())
                })
                .unwrap();
                black_box((n, stats.programmes))
            })
        });
    }
    // The gzip decode on its own, for the floor of the gzip path.
    g.bench_function(format!("gunzip_only/{CHANNELS}x{DAYS}d"), |b| {
        b.iter(|| {
            let mut reader = fetch::open_reader(&f.gz).unwrap();
            black_box(std::io::copy(&mut reader, &mut std::io::sink()).unwrap())
        })
    });
    g.finish();
}

/// The whole first refresh of a guide file into a fresh database.
fn refresh(c: &mut Criterion, f: &Files) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let mut g = c.benchmark_group("epg_refresh");
    g.sample_size(10).measurement_time(Duration::from_secs(60));
    g.throughput(Throughput::Bytes(f.bytes));
    for (name, path) in [("plain", &f.plain), ("gzip", &f.gz)] {
        let url = path.to_string_lossy().into_owned();
        g.bench_function(format!("{name}/{CHANNELS}x{DAYS}d"), |b| {
            b.iter_batched(
                || {
                    let dir = tempfile::tempdir().unwrap();
                    let state = rt
                        .block_on(AppState::new(
                            dir.path().to_path_buf(),
                            Arc::new(NoopSink),
                            false,
                        ))
                        .unwrap();
                    state.settings.write().epg_urls = vec![url.clone()];
                    (dir, state)
                },
                |(dir, state)| {
                    let stats = rt
                        .block_on(iptv_core::epg::refresh_now(state.clone(), &url))
                        .unwrap();
                    assert!(stats.programs > 300_000);
                    (dir, state)
                },
                BatchSize::PerIteration,
            )
        });
    }
    g.finish();
}

fn benches(c: &mut Criterion) {
    let f = files();
    parse(c, &f);
    refresh(c, &f);
}

criterion_group!(epg, benches);
criterion_main!(epg);
