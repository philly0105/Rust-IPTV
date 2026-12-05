# AGENTS.md

Tsrust IPTV: a Tauri 2 desktop app and an axum web server, both thin hosts around the Rust core in `crates/iptv-core`. The React/TypeScript UI is in `src/`.

## Checking a change

- Many repository rules are tests that scan the source (vitest files under `src/`, Rust files under `crates/*/tests/`). A failing one says which rule it guards: follow the rule rather than editing the test.
- TypeScript: `pnpm typecheck`, then `pnpm vitest run <test files or folders for what you changed>`.
- Rust: `cargo test -p <crate> --test <file>` or `--lib <module>`, `cargo clippy -p <crate> --all-targets -- -D warnings`, `cargo fmt --all`.
- The full suites are slow. Run the tests that cover your change.

## Rules no check enforces

- The app never phones home. The Privacy section of README.md lists every outside connection; a new third-party service must be opt-in or confined to the page that needs it, and must be added there.
- IPTV panels count every open request against the account's connection limit and refuse or kick past it, so any new request to a provider must count against that source's budget.
- Never log stream URLs, credentials, tokens or MAC addresses.

## Subsystem notes

- Design decisions, accepted tradeoffs and rules for each subsystem are in `docs/` (index: `docs/README.md`). Read the page for the area you change.

## Process and style

- Comments say why, in plain words.
- When you make a design decision or accept a tradeoff that a later change could undo, add one line to that subsystem's page under `docs/architecture/`. User-visible changes also go in `docs/user-guide.md`.
- Commits: a short imperative subject, then a plain-prose body that says what changed and why.
