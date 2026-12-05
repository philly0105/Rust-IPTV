# Image cache

## Rules no test checks

- Only the writer task in `crates/iptv-core/src/imagecache/store.rs` writes the `image_cache` table; any other write would bypass its running byte total, its background gate and its protection of pending rows.
- The wait limit in `fetch_sized_within` wraps only the upstream fetch. Keep the guard check and the cache lookups outside it, so a cached image is never answered with `Pending` (504).
- Consult the host breaker only right before the upstream request, after the cache lookups, so disk hits and variants made from a cached original are still served while a host's breaker is open.
- The client's `IMAGE_WIDTH_BUCKETS` (`src/api/images.ts`) must match the core's `resize::WIDTH_BUCKETS`, so a card keeps one URL, and one browser-cache entry, per stored variant.

## Design decisions

- Desktop image URLs carry a per-launch token and a random port, so the webview's HTTP cache is cold on every launch; the disk cache still answers without an upstream fetch. A stable image origin (a fixed loopback port or a token-free image path) would change the loopback proxy's hardening model. Do not add one without a separate decision.
- In server mode a host name that resolves to a private address is refused only when it is fetched, so a copy cached through a trusted source is served to a request without that source. Do not resolve names before each cache hit to close this: it would cost a DNS lookup per cached image, break offline use, and protect nothing, because any caller may name any `sourceId`.
