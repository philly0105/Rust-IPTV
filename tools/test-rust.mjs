// The Rust tests: `pnpm test:rust [arguments]`, the whole workspace unless the arguments name
// packages (`pnpm test:rust -p iptv-core`).
//
// Runs them side by side with cargo-nextest (settings in .config/nextest.toml), or with the much
// slower `cargo test` when it is not installed. Plain Node, no dependencies.

import { spawnSync } from 'node:child_process';

const passed = process.argv.slice(2);
const args = passed.some((a) => /^(?:-p|--package|--workspace)/.test(a)) ? passed : ['--workspace', ...passed];
const cargo = (argv, stdio) => spawnSync('cargo', argv, { stdio }).status ?? 1;

const nextest = cargo(['nextest', '--version'], 'ignore') === 0;
if (!nextest) {
  console.warn('cargo-nextest is not installed, so this runs `cargo test`, which takes about four times as long.');
  console.warn('To install it: cargo install cargo-nextest --locked\n');
}
process.exit(cargo([...(nextest ? ['nextest', 'run'] : ['test']), ...args], 'inherit'));
