# First-run tour and What's new

## Bundle

- No onboarding code (host, store, decision, overlays, release notes) belongs in the entry chunk.
- `host.tsx`, `store.ts`, `decide.ts` and `persist.ts` never statically import `notes.ts`, the barrel (`index.ts`), `lucide-react`, `tour/Tour` or `WhatsNewDialog`, so `RELEASE_NOTES` and its lucide icons stay out of the host's chunk.
- The host loads `Tour` and `WhatsNewDialog` only through `import()`, as separate chunks.
- `store.ts` has no React or UI imports, so callers that only open an overlay do not pull the overlays into their chunks.
- Outside `src/features/onboarding`, production code imports only `@/features/onboarding/store` statically, loads the host only through `import('@/features/onboarding/host')`, and never imports the barrel.

## Release notes

- Word each note so it is true in both the desktop app and server mode. The screenshot note says "save the current frame as an image" because the desktop app saves to the Tsrust IPTV folder in Pictures while server mode downloads the file.
- A note that applies to only one mode sets the item's `platform` field, so What's new shows it only on that host.
- The app version is set in four places that move together: `package.json`, the workspace `Cargo.toml` (`app.info` reports iptv-core's `CARGO_PKG_VERSION`), `crates/iptv-tauri/tauri.conf.json`, and the newest `RELEASE_NOTES` entry.
