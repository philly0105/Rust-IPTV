// Entry-chunk budget (C4, SC10): `pnpm build && pnpm size:check`.
//
// Prints every JavaScript chunk in dist/assets, largest first, and exits 1 when the entry chunk
// (`dist/assets/index-*.js`, the module script index.html loads) is over BUDGET bytes, when
// Home's route chunk statically loads player code (performance audit SH-2) or its card menus, when the Search,
// Settings, category-grid or Sports route chunks statically load the player's UI, when a chunk other
// than the entry is named index-*.js, when the entry or Home's route chunk statically loads cmdk,
// when onboarding code lands in the entry or the boot vendor chunks, or when there is no build to
// check. The Live and Guide route chunks are measured too and noted while they still load the
// player's controls (see ROUTES). Plain Node, no dependencies.
//
//   node tools/check-bundle.mjs [distDir]    (default: dist)
//
// See docs/architecture/performance.md for what lives in the entry and how to keep it small.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';

/** About 10 % over the 243,927-byte entry measured before Run 1 (run.md SC10). */
const BUDGET = 268_000;
const ENTRY = /^index-[\w-]+\.js$/;
/**
 * Player chunks (named after their first module: the player store, `playback`, `mpvExtras`, the
 * `@/features/player` barrel, the stage and the engines). A lazy route renders only after its
 * static imports have run, so one of these in Home's static closure made a cold Home wait for
 * about 97 kB of player code it needs only after a click. Home loads the player behind import().
 */
const PLAYER = /^(?:store|playback|mpvExtras|player-index|PlayerStage|PlayerDock|Controls|hls|mpegts|shaka-player\.compiled)-[\w-]+\.js$/;
/**
 * The player's UI: the barrel, the dock, the stage, the controls (whose chunk also holds the
 * player's stores and subscriptions: reconnect, failover, sleep timer, zap banner) and the engines.
 * A page that only formats or resumes titles may load the player store (`vod/lib/format.ts` reads
 * its resume rules), not these. A static import of `@/features/player` for `playItem` put the
 * controls chunk, 69 kB, in front of Search's and the category grids' first render; the duration
 * helper merged into the player's subtitle chunk did the same to Settings.
 */
const PLAYER_UI = /^(?:player-index|PlayerStage|PlayerDock|Controls|hls|mpegts|shaka-player\.compiled)-[\w-]+\.js$/;
/** The chunk Controls.tsx starts; the route checks fail when it is gone, so a rename cannot switch them off. */
const CONTROLS = /^Controls-[\w-]+\.js$/;
/**
 * Lazy route chunks, named after their page module, and the player chunks each must not reach
 * through static imports. Home plays only through import() (SH-2); Search plays a channel, a
 * category grid's poster menu plays a movie and Sports plays a game's channel the same way.
 *
 * Live and the guide draw the stage (`PlayerStage`), but the controls come with the dock, which the
 * shell loads; they reach the controls chunk only because the `@/features/player` barrel exports
 * `PlayerDock`, so importing `PlayerStage` from it puts the dock's whole graph in their chunks'
 * reach (measured: about 37 kB gzipped each before their first render). `pending` routes print a
 * note instead of failing until that is fixed in the player feature; the check says when a pending
 * route is clean, so the note can become a guard.
 */
const ROUTES = [
  { name: 'Home', chunk: /^DashboardPage-[\w-]+\.js$/, page: 'src/shell/dashboard/DashboardPage.tsx', forbid: PLAYER, what: 'player code' },
  { name: 'Search', chunk: /^SearchPage-[\w-]+\.js$/, page: 'src/features/vod/pages/SearchPage.tsx', forbid: PLAYER_UI, what: "the player's UI" },
  { name: 'Settings', chunk: /^SettingsPage-[\w-]+\.js$/, page: 'src/features/settings/SettingsPage.tsx', forbid: PLAYER, what: 'player code' },
  { name: 'Category grid', chunk: /^CategoryGridPage-[\w-]+\.js$/, page: 'src/features/vod/pages/CategoryGridPage.tsx', forbid: PLAYER_UI, what: "the player's UI" },
  { name: 'Sports', chunk: /^SportsPage-[\w-]+\.js$/, page: 'src/features/sports/pages/SportsPage.tsx', forbid: PLAYER_UI, what: "the player's UI" },
  { name: 'Live', chunk: /^LivePage-[\w-]+\.js$/, page: 'src/features/live/components/LivePage.tsx', forbid: CONTROLS, what: "the player's controls", pending: true },
  { name: 'Guide', chunk: /^EpgGridPage-[\w-]+\.js$/, page: 'src/features/live/components/EpgGridPage.tsx', forbid: CONTROLS, what: "the player's controls", pending: true },
];
/** The chunk of Home's card menus (`src/shell/dashboard/ChannelMenuBody.tsx`), which Home loads with import(). */
const MENU_BODY = /^ChannelMenuBody-[\w-]+\.js$/;
/**
 * cmdk's own markup (its list's sizer element and its item-select event), which no app module
 * names. Only the command palette uses cmdk and loads behind import(), so on a cold start neither
 * the entry nor Home's route chunk should reach it.
 */
const CMDK = /["']cmdk-(?:list-sizer|item-select)["']/;
/**
 * Strings only onboarding code holds, each one surviving minification. The shell mounts the
 * onboarding host with import(), and the tour, What's new and the release notes load behind it, so
 * none of these belongs in the entry or a boot vendor chunk.
 */
const ONBOARDING = [
  { what: 'the onboarding store, decision or host', marker: /\bkind:\s*["']whatsNew["']/ },
  { what: "onboarding's marker writes (persist.ts)", marker: /\[onboarding\] could not store/ },
  { what: "What's new (WhatsNewDialog.tsx)", marker: /["']whats-new-list["']/ },
  { what: 'the tour (tour/Tour.tsx)', marker: /["']tour-card["']/ },
  { what: 'the release notes (notes.ts)', marker: /\{\s*key:\s*["']note[A-Z]\w*["'],\s*icon:/ },
];
/** A static `import`/`export ... from "./chunk.js"` in Rollup's output; `import("./x.js")` is not one. */
const STATIC_IMPORT = /\b(?:import|export)\s*(?:\{[^}]*\}\s*from\s*|\*\s*as\s*[\w$]+\s*from\s*|[\w$]+\s*from\s*)?["']\.\/([\w.-]+\.js)["']/g;

const dist = resolve(process.argv[2] ?? 'dist');
const assets = join(dist, 'assets');
const shown = relative(process.cwd(), assets) || assets;

function fail(message) {
  console.error(`size:check: ${message}`);
  process.exit(1);
}

if (!existsSync(assets)) fail(`${shown} not found; run pnpm build first.`);

const bytes = (n) => n.toLocaleString('en-US');
const count = (n) => `${bytes(n)} byte${n === 1 ? '' : 's'}`;
const kb = (n) => `${(n / 1000).toFixed(2)} kB`;

const chunks = readdirSync(assets)
  .filter((file) => file.endsWith('.js'))
  .map((file) => {
    const data = readFileSync(join(assets, file));
    return { file, size: statSync(join(assets, file)).size, gzip: gzipSync(data).length };
  })
  .sort((a, b) => b.size - a.size || a.file.localeCompare(b.file));

if (chunks.length === 0) fail(`no .js files in ${shown}; run pnpm build first.`);

// The script index.html loads is the real entry; it should be the only index-*.js
// (vite.config.ts names lazy feature barrels after their folder).
let htmlEntry = null;
try {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  htmlEntry = /<script\b[^>]*\bsrc="(?:[^"]*\/)?assets\/([^"/]+\.js)"/.exec(html)?.[1] ?? null;
} catch {
  // No index.html: fall back to the file name alone.
}

const entries = chunks.filter((c) => ENTRY.test(c.file));
const sizeWidth = bytes(chunks[0].size).length;
const gzipWidth = kb(Math.max(...chunks.map((c) => c.gzip))).length;

console.log(`JavaScript chunks in ${shown}, largest first (bytes, gzip):`);
for (const c of chunks) {
  const mark = ENTRY.test(c.file) ? (c.file === htmlEntry || !htmlEntry ? '  <- entry' : '  <- index-*.js') : '';
  console.log(`  ${bytes(c.size).padStart(sizeWidth)}  ${kb(c.gzip).padStart(gzipWidth)} gz  ${c.file}${mark}`);
}
const total = chunks.reduce((sum, c) => sum + c.size, 0);
console.log(`  ${chunks.length} chunks, ${bytes(total)} bytes in all.`);
console.log('');

if (entries.length === 0) fail(`no entry chunk (index-*.js) in ${shown}.`);
if (htmlEntry && !ENTRY.test(htmlEntry)) fail(`index.html loads ${htmlEntry}, which is not an index-*.js chunk.`);
// The budget and the leak checks below find the entry by that name, and a lazy chunk named after
// an index.ts barrel would escape the player patterns; vite.config.ts names those <folder>-index-*.js.
if (entries.length > 1) {
  fail(`${entries.length} chunks are named index-*.js (${entries.map((c) => c.file).join(', ')}); only the entry may be. Name a lazy chunk that starts at an index.ts barrel <folder>-index-*.js (chunkFileNames in vite.config.ts).`);
}
if (htmlEntry && entries[0].file !== htmlEntry) fail(`index.html loads ${htmlEntry}, but the index-*.js chunk in ${shown} is ${entries[0].file}.`);

let over = false;
for (const c of entries) {
  const left = BUDGET - c.size;
  const verdict = left >= 0 ? `${count(left)} left` : `${count(-left)} OVER`;
  console.log(`Entry ${c.file}: ${bytes(c.size)} bytes of ${bytes(BUDGET)} (${verdict}).`);
  if (left < 0) over = true;
}
if (over) {
  fail(`entry chunk over the ${bytes(BUDGET)}-byte budget. Load the new code lazily (route chunks, dialogs behind import()); see docs/architecture/performance.md.`);
}
console.log('size:check: entry chunk within budget.');
console.log('');

/** Every chunk `file` loads through static imports, itself included (each chunk read once). */
function staticClosure(file) {
  const seen = new Set();
  const stack = [file];
  while (stack.length > 0) {
    const next = stack.pop();
    if (seen.has(next) || !existsSync(join(assets, next))) continue;
    seen.add(next);
    for (const m of readFileSync(join(assets, next), 'utf8').matchAll(STATIC_IMPORT)) stack.push(m[1]);
  }
  return seen;
}

const boot = (f) => ENTRY.test(f) || /^(?:vendor|locale)-/.test(f);
if (!chunks.some((c) => CONTROLS.test(c.file))) {
  fail(`no player controls chunk (Controls-*.js) in ${shown}; update CONTROLS and PLAYER_UI in tools/check-bundle.mjs if the module moved.`);
}
const leaks = [];
const notes = [];
for (const route of ROUTES) {
  const page = chunks.find((c) => route.chunk.test(c.file));
  if (!page) fail(`no ${route.name} route chunk (${route.page}) in ${shown}; update ROUTES in tools/check-bundle.mjs if the page moved.`);
  const closure = staticClosure(page.file);
  const beyondBoot = chunks.filter((c) => closure.has(c.file) && !boot(c.file));
  const routeBytes = beyondBoot.reduce((sum, c) => sum + c.size, 0);
  const routeGzip = beyondBoot.reduce((sum, c) => sum + c.gzip, 0);
  console.log(`${route.name} ${page.file}: ${beyondBoot.length} chunks, ${bytes(routeBytes)} bytes (${kb(routeGzip)} gz) beyond the boot chunks before its first render.`);
  const player = [...closure].filter((f) => route.forbid.test(f)).sort();
  if (player.length === 0) {
    if (route.pending) notes.push(`${route.name} no longer loads ${route.what}: drop \`pending\` from its ROUTES entry so the check guards it.`);
  } else if (route.pending) {
    notes.push(`${route.name} still loads ${route.what} (${player.join(', ')}) before its first render; take PlayerDock out of the @/features/player barrel and have the shell load it from its own module.`);
  } else {
    leaks.push(`The ${route.name} route chunk statically loads ${route.what} (${player.join(', ')}).`);
  }
}
// Home's card menus (multi-view, lists, channel edits, parental items, Live's ContextMenu) load
// with import() on the first menu request (ChannelCardMenu.tsx). In Home's static imports they were
// 13 of the 27 chunks a cold Home waited for.
const menuBody = chunks.find((c) => MENU_BODY.test(c.file));
if (!menuBody) fail(`no Home card menu chunk (ChannelMenuBody-*.js) in ${shown}; update MENU_BODY in tools/check-bundle.mjs if the module moved.`);
const homePage = chunks.find((c) => ROUTES[0].chunk.test(c.file));
if (staticClosure(homePage.file).has(menuBody.file)) {
  fail(`the Home route chunk statically loads its card menus (${menuBody.file}); load ChannelMenuBody with import() (ChannelCardMenu.tsx).`);
}
for (const note of notes) console.log(`size:check: note: ${note}`);
if (leaks.length > 0) {
  fail(`${leaks.join(' ')} Load the player inside the click handler with import('@/features/player'), and import the store from '@/features/player/store' where a page reads it; see docs/architecture/performance.md.`);
}
console.log("size:check: no player code in the Home or Settings route chunks' static imports, and none of the player's UI in Search's, the category grid's or Sports'.");
console.log("size:check: Home's card menus stay out of its route chunk's static imports.");

const sources = new Map(chunks.map((c) => [c.file, readFileSync(join(assets, c.file), 'utf8')]));
/** The chunks whose source matches `marker`. */
const holding = (marker) => chunks.filter((c) => marker.test(sources.get(c.file))).map((c) => c.file);
/** What every start loads: the entry, the chunks it imports statically and the vendor chunks index.html preloads. */
const bootChunks = new Set([...staticClosure(entries[0].file), ...chunks.filter((c) => /^vendor-/.test(c.file)).map((c) => c.file)]);

// The command palette is the only user of cmdk and loads with import(): a cold start on Home never
// waits for it.
const cmdk = holding(CMDK);
if (cmdk.length === 0) fail(`no chunk holds cmdk (${CMDK}) in ${shown}; update CMDK in tools/check-bundle.mjs if the package changed.`);
const coldHome = new Set([...bootChunks, ...staticClosure(homePage.file)]);
const cmdkCold = cmdk.filter((f) => coldHome.has(f));
if (cmdkCold.length > 0) {
  fail(`cmdk is in the entry's or Home's static imports (${cmdkCold.join(', ')}); load the command palette with import() and keep cmdk out of the boot vendor chunks.`);
}
console.log("size:check: cmdk stays out of the entry's and Home's static imports.");

// Onboarding loads behind the shell's import('@/features/onboarding/host'), not with the boot chunks.
for (const { what, marker } of ONBOARDING) {
  const holders = holding(marker);
  if (holders.length === 0) fail(`no chunk holds ${what} (${marker}) in ${shown}; update ONBOARDING in tools/check-bundle.mjs if the code changed.`);
  const inBoot = holders.filter((f) => bootChunks.has(f));
  if (inBoot.length > 0) {
    fail(`${inBoot.join(', ')} ${inBoot.length === 1 ? 'holds' : 'hold'} ${what}, but no boot chunk may; load onboarding through import('@/features/onboarding/host'), and keep static imports of @/features/onboarding/store out of modules the entry loads.`);
  }
}
console.log('size:check: no onboarding code in the entry or the boot vendor chunks.');
