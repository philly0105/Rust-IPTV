# AGENTS.md

Tsrust IPTV: a Tauri 2 desktop app and an axum web server, both thin hosts around the Rust core in `crates/iptv-core`. The React/TypeScript UI is in `src/`.

## Checking a change

- Many repository rules are tests that scan the source (vitest files under `src/`, Rust files under `crates/*/tests/`). A failing one says which rule it guards: follow the rule rather than editing the test.
- TypeScript: `pnpm typecheck`, then `pnpm vitest run <test files or folders for what you changed>`.
- Rust: `cargo test -p <crate> --test <file>` or `--lib <module>`, `cargo clippy -p <crate> --all-targets -- -D warnings`, `cargo fmt --all`.
- The full suites are slow. When your change is finished, run the tests that cover it, once. The lead agent runs the full suites once, at the very end of the job.

## Rules no check enforces

- The app never phones home. The Privacy section of README.md lists every outside connection; a new third-party service must be opt-in or confined to the page that needs it, and must be added there.
- IPTV panels count every open request against the account's connection limit and refuse or kick past it, so any new request to a provider must count against that source's budget.
- Never log stream URLs, credentials, tokens or MAC addresses.
