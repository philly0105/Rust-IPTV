//! M3U playlist loading, from the parser alone to the full import a user
//! waits for when adding or refreshing a playlist file.
//!
//! Run: `cargo bench -p iptv-core --bench m3u_load`

mod common;

use criterion::{criterion_group, criterion_main, BatchSize, Criterion, Throughput};
use iptv_core::events::BroadcastSink;
use iptv_core::m3u::{M3uReader, RowBuilder};
use iptv_core::model::{M3uOrigin, SourceKind};
use iptv_core::sources::{AddSourceArgs, M3uAddInput};
use iptv_core::AppState;
use std::hint::black_box;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;

const SIZES: [usize; 2] = [50_000, 200_000];

fn file_args(path: &Path) -> AddSourceArgs {
    AddSourceArgs {
        kind: SourceKind::M3u,
        name: "bench".into(),
        auto_refresh: Some(false),
        m3u: Some(M3uAddInput {
            origin: Some(M3uOrigin::File),
            file_path: Some(path.to_string_lossy().into_owned()),
            ..Default::default()
        }),
        xtream: None,
        stalker: None,
    }
}

/// A fresh data directory with the m3u importer registered.
struct Env {
    state: Arc<AppState>,
    dir: tempfile::TempDir,
}

fn env(rt: &tokio::runtime::Runtime) -> Env {
    let dir = tempfile::tempdir().unwrap();
    let (sink, _events) = BroadcastSink::channel(1024);
    let state = rt
        .block_on(AppState::new(
            dir.path().to_path_buf(),
            Arc::new(sink),
            false,
        ))
        .unwrap();
    rt.block_on(iptv_core::m3u::init(state.clone())).unwrap();
    Env { dir, state }
}

/// Parsing only: bytes in memory through [`M3uReader`].
fn parse(c: &mut Criterion) {
    let mut g = c.benchmark_group("m3u_parse");
    g.sample_size(10).measurement_time(Duration::from_secs(10));
    for n in SIZES {
        let text = common::m3u_plus(n, "user");
        g.throughput(Throughput::Bytes(text.len() as u64));
        g.bench_function(format!("plain/{n}"), |b| {
            b.iter(|| {
                let reader = M3uReader::new(std::io::Cursor::new(&text[..]));
                black_box(reader.count())
            })
        });
        if n == 200_000 {
            let gz = common::gzip(&text);
            g.bench_function(format!("gzip/{n}"), |b| {
                b.iter(|| {
                    let reader = M3uReader::new(std::io::Cursor::new(&gz[..]));
                    black_box(reader.count())
                })
            });
        }
    }
    g.finish();
}

/// Parsing plus building every catalog row (ids, categories, series
/// grouping), with no database.
fn rows(c: &mut Criterion) {
    let mut g = c.benchmark_group("m3u_rows");
    g.sample_size(10).measurement_time(Duration::from_secs(10));
    for n in SIZES {
        let text = common::m3u_plus(n, "user");
        g.throughput(Throughput::Elements(n as u64));
        g.bench_function(format!("{n}"), |b| {
            b.iter(|| {
                let mut builder = RowBuilder::new("bench");
                let mut kept = 0usize;
                for entry in M3uReader::new(std::io::Cursor::new(&text[..])) {
                    if let Some(row) = builder.push(entry) {
                        kept += black_box(row).title.len();
                    }
                }
                let (series, legacy) = builder.take_series();
                black_box((kept, series.len(), legacy.len()))
            })
        });
    }
    g.finish();
}

/// The whole import of a playlist file: adding it as a new source (parse,
/// rows, catalog write, index and search rebuild, commit, checkpoint), and
/// refreshing it after the provider rotated every stream URL's token.
fn import(c: &mut Criterion) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let mut g = c.benchmark_group("m3u_import");
    g.sample_size(10).measurement_time(Duration::from_secs(30));
    for n in SIZES {
        let text = common::m3u_plus(n, "user");
        let rotated = common::m3u_plus(n, "rotated");
        g.throughput(Throughput::Elements(n as u64));
        g.bench_function(format!("add/{n}"), |b| {
            b.iter_batched(
                || {
                    let e = env(&rt);
                    let path = e.dir.path().join("list.m3u");
                    std::fs::write(&path, &text).unwrap();
                    (e, path)
                },
                |(e, path)| {
                    let src = rt
                        .block_on(iptv_core::sources::add(e.state.clone(), file_args(&path)))
                        .map_err(|e| e.error)
                        .unwrap();
                    assert!(src.channel_count > 0);
                    e
                },
                BatchSize::PerIteration,
            )
        });
        if n == 200_000 {
            g.bench_function(format!("refresh/{n}"), |b| {
                b.iter_batched(
                    || {
                        let e = env(&rt);
                        let path = e.dir.path().join("list.m3u");
                        std::fs::write(&path, &text).unwrap();
                        let src = rt
                            .block_on(iptv_core::sources::add(e.state.clone(), file_args(&path)))
                            .map_err(|e| e.error)
                            .unwrap();
                        std::fs::write(&path, &rotated).unwrap();
                        (e, src.id)
                    },
                    |(e, id)| {
                        let (_, summary) = rt
                            .block_on(iptv_core::sources::run_import(e.state.clone(), &id))
                            .unwrap();
                        assert!(!summary.unchanged);
                        e
                    },
                    BatchSize::PerIteration,
                )
            });
        }
    }
    g.finish();
}

criterion_group!(benches, parse, rows, import);
criterion_main!(benches);
