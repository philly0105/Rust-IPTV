//! The local part of starting a stream: the RPC that turns a catalog ref
//! into the URL handed to the player, on an Xtream source of 100k channels
//! and 50k movies whose server is never contacted (live, catch-up with a
//! known server clock, and a movie with a stored container all build their
//! URL without a provider request). `floor/*` times what every such call
//! pays before any of its own work.
//!
//! Run: `cargo bench -p iptv-core --bench stream_start`

mod common;

use criterion::{criterion_group, criterion_main, Criterion};
use iptv_core::model::{ContentType, ItemRef};
use iptv_core::xtream::meta::{self, ServerMeta};
use serde_json::{json, Value};
use std::time::Duration;

fn item_ref(sid: &str, ct: &str, id: &str) -> Value {
    json!({"sourceId": sid, "contentType": ct, "itemId": id})
}

fn bench(c: &mut Criterion) {
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap();
    let env = rt.block_on(async {
        let env = common::env().await;
        common::seed(&env.state, 100_000, 50_000, 0).await;
        // A known server clock, as after the first account call.
        let rt = meta::runtime(&env.state);
        env.state
            .db_call(move |c| {
                meta::store_meta(
                    c,
                    &rt,
                    "live",
                    &ServerMeta {
                        offset_seconds: 0,
                        allowed_output_formats: vec!["m3u8".into(), "ts".into()],
                        timezone: None,
                    },
                )
            })
            .await
            .unwrap();
        env
    });
    let state = env.state.clone();
    let router = iptv_core::rpc::build_router();
    let call = |method: &str, args: Value| {
        rt.block_on(router.dispatch(state.clone(), method, args))
            .unwrap_or_else(|e| panic!("{method}: {e:?}"))
    };
    let start = (chrono::Utc::now() - chrono::Duration::hours(2))
        .to_rfc3339_opts(chrono::SecondsFormat::Secs, true);

    let mut g = c.benchmark_group("stream_start");
    g.sample_size(50)
        .warm_up_time(Duration::from_millis(500))
        .measurement_time(Duration::from_secs(3));

    let live = json!({"ref": item_ref("live", "live", "51234")});
    g.bench_function("xtream.streamUrl/live", |b| {
        b.iter(|| call("xtream.streamUrl", live.clone()))
    });
    let live_ts = json!({"ref": item_ref("live", "live", "51234"), "autoFormat": "ts"});
    g.bench_function("xtream.streamUrl/live_ts", |b| {
        b.iter(|| call("xtream.streamUrl", live_ts.clone()))
    });
    let movie = json!({"ref": item_ref("vod", "movie", "m31337")});
    g.bench_function("xtream.streamUrl/movie", |b| {
        b.iter(|| call("xtream.streamUrl", movie.clone()))
    });
    let catchup =
        json!({"ref": item_ref("live", "live", "51236"), "start": start, "durationMinutes": 60});
    g.bench_function("xtream.catchupUrl/live", |b| {
        b.iter(|| call("xtream.catchupUrl", catchup.clone()))
    });
    // M3U-style playback reads the row when the list had no URL.
    let item = json!({"ref": item_ref("live", "live", "51234")});
    g.bench_function("catalog.item/live", |b| {
        b.iter(|| call("catalog.item", item.clone()))
    });

    // Floors: a pool round trip with no SQL, and one row by key.
    g.bench_function("floor/db_call_noop", |b| {
        b.iter(|| rt.block_on(state.db_call(|_| Ok(()))).unwrap())
    });
    let r = ItemRef {
        source_id: "live".into(),
        content_type: ContentType::Live,
        item_id: "51234".into(),
    };
    g.bench_function("floor/get_named_direct", |b| {
        let conn = state.db.get().unwrap();
        b.iter(|| iptv_core::catalog::get_named(&conn, &r).unwrap())
    });
    g.finish();
}

criterion_group!(benches, bench);
criterion_main!(benches);
